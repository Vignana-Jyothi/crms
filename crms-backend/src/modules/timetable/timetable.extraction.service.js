const { exec } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function extractTextFromFile(file) {
  if (!file || !file.buffer) {
    throw new Error('No file provided for extraction.');
  }

  const tempDir = os.tmpdir();
  const fileExt = file.originalname ? path.extname(file.originalname).toLowerCase() : '.png';
  
  if (fileExt === '.csv') {
    const content = file.buffer.toString('utf-8');
    const lines = content.split(/\r?\n/).filter(line => line.trim());
    if (lines.length > 0) {
      const headers = lines[0].split(',').map(h => h.trim());
      const rows = lines.slice(1).map(line => {
        const split = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
        const rowObj = {};
        headers.forEach((h, i) => { rowObj[h] = split[i] ? split[i].replace(/^"|"$/g, '').trim() : ''; });
        return rowObj;
      });
      return JSON.stringify([{ page: 1, rows }]);
    }
    return JSON.stringify([{ page: 1, rows: [] }]);
  }

  const tempFilePath = path.join(tempDir, `${crypto.randomUUID()}${fileExt}`);
  
  try {
    await fs.writeFile(tempFilePath, file.buffer);
    
    // Path to the python script
    const scriptPath = path.join(__dirname, 'timetable_ocr.py');
    // If we're inside the docker container, use the venv python
    const pythonPath = process.env.PATH && process.env.PATH.includes('/opt/venv/bin') ? 'python3' : '/opt/venv/bin/python3';
    
    const command = `${pythonPath} "${scriptPath}" "${tempFilePath}" --print`;
    
    const output = await new Promise((resolve, reject) => {
      exec(command, { maxBuffer: 1024 * 1024 * 10 }, (error, stdout, stderr) => {
        if (error) {
          console.error("Python script error:", error);
          console.error("stderr:", stderr);
          // Return a mock JSON so the error is visible in the UI grid
          const errStr = (stderr || error.message || "Unknown error").substring(0, 500).replace(/\n/g, ' | ');
          resolve(JSON.stringify([{
            page: 1,
            rows: [{
              "Day": "Monday",
              "Start Time": "00:00",
              "End Time": "00:00",
              "Subject": `PYTHON ERROR: ${errStr}`,
              "Year": "", "Dept": "", "Section": "", "Faculty": "", "Classroom": ""
            }]
          }]));
        } else {
          resolve(stdout);
        }
      });
    });

    return output;
  } finally {
    try {
      await fs.unlink(tempFilePath);
    } catch (e) {
      // ignore unlink errors
    }
  }
}

async function parseTextToTimetable(rawOutput, context) {
  let parsedJson;
  try {
    let jsonStr = rawOutput;
    
    // The python script might print warnings (e.g. from OpenCV or Tesseract) at the top,
    // and status messages like "[..] filename.pdf" or "[ok] filename.json" at the ends.
    // Since the actual JSON output is a list of objects, we can extract it cleanly:
    
    // 1. Strip everything before the first `[` that is followed by `{`
    jsonStr = jsonStr.replace(/^.*?(\[\s*\{)/s, '$1');
    
    // 2. Strip everything after the last `]` that is preceded by `}`
    // We use match and substring here because replacing from the end with regex can be tricky
    const lastBracketMatch = jsonStr.match(/\}\s*\](?![^]*\}\s*\])/); 
    if (lastBracketMatch) {
      jsonStr = jsonStr.substring(0, lastBracketMatch.index + lastBracketMatch[0].length);
    }

    parsedJson = JSON.parse(jsonStr);
  } catch (err) {
    console.error("Failed to parse Python JSON output:", err);
    console.error("Raw output was:", rawOutput.substring(0, 500));
    return [];
  }

  const finalRecords = [];
  if (!parsedJson || parsedJson.length === 0) return finalRecords;

  // Look-ups are per document, not per row: a multi-section timetable is hundreds of
  // rows and this used to hit the database once per row for each of the three.
  const normalize = (s) => (s || '').toString().replace(/[^a-z0-9]/gi, '').toLowerCase();
  const [departments, resourcesList, facultyList] = await Promise.all([
    prisma.department.findMany(),
    // Every room a class can be timetabled in, not only classrooms and labs: DAA is
    // taught in E-237, which is on record as a Seminar Hall, and an auditorium slot
    // ('K.S AUDI') is just as real. Restricting the types here silently dropped those
    // rooms and the class was saved with none.
    prisma.resource.findMany({
      select: { resourceId: true, resourceName: true, resourceType: { select: { typeName: true } } },
    }),
    require('../masterData/masterData.repository').listFaculty(),
  ]);
  const facultyNames = facultyList.map((f) => f.name).filter(Boolean);

  // One insert, delete or substitution apart.
  const oneEditApart = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a.length === b.length) {
      let diff = 0;
      for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) diff += 1;
      return diff === 1;
    }
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    let i = 0;
    while (i < short.length && short[i] === long[i]) i += 1;
    return short.slice(i) === long.slice(i + 1);
  };

  const findDepartment = (val) => {
    const n = normalize(val);
    if (!n) return null;
    const exact = departments.find(
      (d) => normalize(d.branchCode) === n || normalize(d.departmentName) === n);
    if (exact) return exact.departmentId;

    // A scan turns 'CSE-IoT' into 'CSE-IloT' and 'CSE-AIML' into 'CSE-AlML'. Correct a
    // single wrong letter against the branch codes on record, but only when one code is
    // that close - otherwise 'CSE-CS' and 'CSE-DS' would be interchangeable.
    if (n.length >= 4) {
      const near = departments.filter((d) => {
        const code = normalize(d.branchCode);
        return code.length >= 4 && oneEditApart(n, code);
      });
      if (near.length === 1) return near[0].departmentId;
    }

    // A minor names its subject only ('Minor in AIML'), not the full branch code the
    // department is filed under ('CSE-AIML'). Match the tail of a code when exactly one
    // department ends that way; two letters would be too weak, so 'CSE-CS' and
    // 'CSE-DS' are not reachable this way.
    if (n.length >= 3) {
      const tails = departments.filter((d) => {
        const parts = String(d.branchCode || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
        return parts.length > 1 && normalize(parts[parts.length - 1]) === n;
      });
      if (tails.length === 1) return tails[0].departmentId;
    }

    // Prefix matching comes last and takes the longest branch code, never the shortest:
    // every specialisation starts with 'CSE', so the short code would otherwise swallow
    // them all and file an IoT timetable under plain CSE.
    const prefixes = departments
      .filter((d) => normalize(d.branchCode) && n.startsWith(normalize(d.branchCode)))
      .sort((a, b) => normalize(b.branchCode).length - normalize(a.branchCode).length);
    if (prefixes.length) return prefixes[0].departmentId;

    const loose = departments.find(
      (d) => normalize(d.departmentName).includes(n) || n.includes(normalize(d.branchCode)));
    return loose ? loose.departmentId : null;
  };

  // Where a room number exists under more than one record (some rooms are deliberately
  // kept as both a classroom and a lab), pick the same one every time rather than
  // whichever the database happened to return first.
  const TYPE_ORDER = ['classroom', 'lab', 'laboratory', 'seminar hall', 'auditorium'];
  const typeRank = (r) => {
    const i = TYPE_ORDER.indexOf(String(r.resourceType?.typeName || '').toLowerCase());
    return i === -1 ? TYPE_ORDER.length : i;
  };

  const findResource = (val) => {
    const n = normalize(val);
    if (!n) return null;
    const hits = resourcesList.filter(
      (r) => normalize(r.resourceId) === n || normalize(r.resourceName) === n);
    if (!hits.length) return null;
    return hits.slice().sort((a, b) => typeRank(a) - typeRank(b))[0].resourceId;
  };

  // Titles carry no identity and are what a scan mangles first ('Dr.' comes back as
  // 'Or.', 'DrA.', 'ork.'), so they are dropped before names are compared.
  const dropTitle = (s) => (s || '').replace(/^[^a-z0-9]*(mr|mrs|ms|dr|prof|smt|sri)[^a-z0-9]*/i, '');

  // One faculty name from the document -> the matching name on record, or the raw text.
  const resolveFaculty = (val) => {
    const trimmed = (val || '').trim();
    if (!trimmed) return '';
    const exact = facultyNames.find((f) => f.toLowerCase() === trimmed.toLowerCase());
    if (exact) return exact;
    const candidates = [normalize(trimmed), normalize(dropTitle(trimmed))];
    for (const n of candidates) {
      if (!n) continue;
      const hit = facultyNames.find((f) => normalize(f) === n || normalize(dropTitle(f)) === n);
      if (hit) return hit;
    }
    // Containment is a weak signal: 'Aditya' sits inside 'Adithya Kashyap' but is a
    // different person. Trust it only when the shorter of the two names is still long
    // enough to identify somebody, and then take the longest match rather than the
    // first, so a short record never wins over the fuller name it is a prefix of.
    const MIN_CONTAIN = 8;
    let best = '';
    for (const n of candidates) {
      if (n.length < MIN_CONTAIN) continue;
      for (const f of facultyNames) {
        for (const c of [normalize(f), normalize(dropTitle(f))]) {
          if (c.length < MIN_CONTAIN) continue;
          if ((c.includes(n) || n.includes(c)) && normalize(f).length > normalize(best).length) best = f;
        }
      }
      if (best) return best;
    }
    return trimmed;
  };

  for (const page of parsedJson) {
    if (!page.rows || page.rows.length === 0) continue;

    for (const row of page.rows) {
      // The document is the evidence: a value read from it wins, and the screen's
      // filters only fill in what the document does not say.
      const metaSection = (row['Section'] || '').trim() || context.section || '';
      const metaYear = String(row['Year'] || '').trim() || context.studentYear || '';
      const metaDepartmentId = findDepartment(row['Dept']) || context.departmentId || null;
      // 'B.Tech - Minor in AIML' is read off the sheet as MINOR. The document decides,
      // the screen's programme filter only fills in what it does not say.
      const metaProgram = (row['Program'] || '').trim().toUpperCase() || context.program || '';

      // Classroom: 'E-301 / E-302' is one lab in two rooms - map the first that is on record.
      let resourceId = null;
      for (const part of String(row['Classroom'] || '').split('/')) {
        resourceId = findResource(part);
        if (resourceId) break;
      }

      // Faculty: keep every name the document lists, each snapped to the staff list.
      const facultyName = String(row['Faculty'] || '')
        .split('/')
        .map(resolveFaculty)
        .filter(Boolean)
        .join(' / ');

      const convertTime = (timeStr) => {
        if (!timeStr) return '';
        const match = String(timeStr).match(/(\d+):(\d+)\s*(AM|PM)/i);
        if (match) {
          let h = parseInt(match[1], 10);
          const m = match[2];
          const ampm = match[3].toUpperCase();
          if (ampm === 'PM' && h < 12) h += 12;
          if (ampm === 'AM' && h === 12) h = 0;
          return `${h.toString().padStart(2, '0')}:${m}`;
        }
        return timeStr;
      };

      finalRecords.push({
        id: `extracted-${Date.now()}-${Math.random()}`,
        dayOfWeek: row['Day'],
        startTime: convertTime(row['Start Time']),
        endTime: convertTime(row['End Time']),
        courseName: row['Subject'],
        courseShortName: row['Subject'],
        courseCode: row['Course Code'] || '',
        academicYear: row['Academic Year'] || '',
        section: metaSection,
        departmentId: metaDepartmentId,
        studentYear: metaYear,
        ...(metaProgram ? { program: metaProgram } : {}),
        facultyName,
        resourceId,
        rawClassroom: row['Classroom'] || '',
        rawFaculty: row['Faculty'] || '',
      });
    }
  }

  return finalRecords;
}

module.exports = {
  extractTextFromFile,
  parseTextToTimetable
};
