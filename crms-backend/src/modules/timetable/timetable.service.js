const repo = require('./timetable.repository');
const ApiError = require('../../utils/ApiError');
const prisma = require('../../config/prisma');
const eduprimeService = require('../eduprime/eduprime.service');

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// MINOR: a minor runs alongside a student's own degree, so it is its own
// programme - that keeps it from sharing an identity (and a replace) with the
// main timetable of the branch that teaches it.
const PROGRAMS = ['BTECH', 'MTECH', 'MCA', 'MINOR'];

function shouldUnassignRoom(courseCode, courseName) {
  const keywords = ['library', 'lib', 'sports', 'cca', 'eca', 'cva-l', 'mtp'];
  const name = (courseName || '').toLowerCase();
  const code = (courseCode || '').toLowerCase();
  
  return keywords.some(kw => name.includes(kw) || code.includes(kw));
}

async function list(filters) {
  const parsedFilters = { ...filters };
  if (parsedFilters.startTime) {
    parsedFilters.startTime = toTimeValue(parsedFilters.startTime);
  }
  if (parsedFilters.endTime) {
    parsedFilters.endTime = toTimeValue(parsedFilters.endTime);
  }
  return repo.list(parsedFilters);
}

async function getById(timetableId) {
  const item = await repo.findById(timetableId);
  if (!item) {
    throw ApiError.notFound(`Timetable entry ${timetableId} not found`);
  }
  return item;
}

// Grid rows send '' for "not set"; the columns are nullable, and '' would break
// the foreign key on resource_id.
function text(value, maxLen) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed.slice(0, maxLen);
}

function toIntOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

function toTimeValue(timeStr) {
  if (!timeStr) return null;
  if (timeStr instanceof Date) return timeStr;
  timeStr = String(timeStr);
  const match12h = timeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (match12h) {
    let hours = parseInt(match12h[1], 10);
    const minutes = parseInt(match12h[2], 10);
    const period = match12h[3].toUpperCase();
    if (period === 'PM' && hours < 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
    return new Date(`1970-01-01T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00Z`);
  }
  
  const match24h = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (match24h) {
    return new Date(`1970-01-01T${String(match24h[1]).padStart(2, '0')}:${String(match24h[2]).padStart(2, '0')}:00Z`);
  }
  return null;
}

async function syncEduPrime() {
  const resources = await prisma.resource.findMany({
    where: {
      allocatedSemester: { not: null },
      allocatedBranch: { not: null },
      allocatedSection: { not: null }
    }
  });

  let totalSynced = 0;

  for (const resource of resources) {
    const entries = await eduprimeService.getClassTimeTable(
      resource.allocatedSemester,
      resource.allocatedBranch,
      resource.allocatedSection
    );

    if (entries.length > 0) {
      // Clear existing timetable for this resource
      await prisma.timetable.deleteMany({
        where: { resourceId: resource.resourceId, uploadedByUserId: null }
      });

      // Insert new entries
      const dataToInsert = entries.map(entry => {
        // Entry.Day is 1=Monday...7=Sunday. Our DB stores string 'Monday' etc.
        const jsDayNum = entry.Day === 7 ? 0 : entry.Day;
        const dayName = DAY_NAMES[jsDayNum];

        const startT = toTimeValue(entry.StartTime);
        const endT = toTimeValue(entry.EndTime);

        // Only insert if times are valid
        if (!startT || !endT) return null;

        const courseNameStr = entry.CourseName || entry.SubjectName || entry.CourseTitle || null;
        const unassign = shouldUnassignRoom(entry.CourseCode, courseNameStr);

        return {
          resourceId: unassign ? null : resource.resourceId,
          departmentId: resource.departmentId,
          dayOfWeek: dayName,
          startTime: startT,
          endTime: endT,
          courseCode: entry.CourseCode,
          courseName: courseNameStr,
          section: resource.allocatedSection,
          academicYear: '2026-27',
          facultyName: entry.PrimaryFacultyName
        };
      }).filter(Boolean);

      if (dataToInsert.length > 0) {
        await prisma.timetable.createMany({ data: dataToInsert });
        totalSynced += dataToInsert.length;
      }
    }
  }

  return { success: true, totalSynced };
}

async function update(timetableId, data) {
  const allowedData = {};
  if (data.facultyName !== undefined) allowedData.facultyName = data.facultyName;
  if (data.courseCode !== undefined) allowedData.courseCode = data.courseCode;
  if (data.courseName !== undefined) allowedData.courseName = data.courseName;
  if (data.resourceId !== undefined) {
    allowedData.resourceId = data.resourceId === '' ? null : data.resourceId;
  }
  if (data.section !== undefined) allowedData.section = data.section;
  
  return prisma.timetable.update({
    where: { timetableId: parseInt(timetableId, 10) },
    data: allowedData
  });
}

async function create(data) {
  if (data.startTime) data.startTime = toTimeValue(data.startTime);
  if (data.endTime) data.endTime = toTimeValue(data.endTime);
  return repo.create(data);
}

async function batchCreate(entries, { replaceExisting = false } = {}) {
  if (!entries || !Array.isArray(entries)) {
    throw ApiError.badRequest('Entries must be an array');
  }

  const processedEntries = entries.map(entry => {
    // Only real columns reach Prisma. The upload grid also carries helper fields
    // (id, rawClassroom, rawFaculty, ...) and Prisma rejects the whole batch on
    // an unknown key, so whitelist instead of spreading the row.
    const data = {
      dayOfWeek: text(entry.dayOfWeek, 10),
      startTime: toTimeValue(entry.startTime),
      endTime: toTimeValue(entry.endTime),
      courseCode: text(entry.courseCode, 255),
      courseName: text(entry.courseName, 500),
      courseShortName: text(entry.courseShortName, 255),
      section: text(entry.section, 20),
      academicYear: text(entry.academicYear, 20),
      studentYear: text(entry.studentYear, 20),
      facultyName: text(entry.facultyName, 500),
      resourceId: text(entry.resourceId, 20),
      departmentId: toIntOrNull(entry.departmentId),
      uploadedByUserId: toIntOrNull(entry.uploadedByUserId),
    };

    // Unknown programs fall back to the column default (BTECH)
    if (PROGRAMS.includes(entry.program)) data.program = entry.program;

    if (shouldUnassignRoom(data.courseCode, data.courseName)) {
      data.resourceId = null;
    }

    return data;
  });

  // A room id that is not in the resource table would fail the foreign key and
  // abort the import; drop it and keep the class instead.
  const roomIds = [...new Set(processedEntries.map(e => e.resourceId).filter(Boolean))];
  if (roomIds.length) {
    const known = new Set(
      (await prisma.resource.findMany({
        where: { resourceId: { in: roomIds } },
        select: { resourceId: true },
      })).map(r => r.resourceId)
    );
    processedEntries.forEach(e => {
      if (e.resourceId && !known.has(e.resourceId)) e.resourceId = null;
    });
  }

  if (!replaceExisting) {
    const created = await repo.batchCreate(processedEntries);
    return { ...created, deleted: 0, replacedSections: 0 };
  }

  // Uploading a section's timetable means "this is the timetable now". Without
  // clearing what is already stored for that section, the old classes stay and the
  // week view shows two subjects in every slot ('OS LAB / CN&SE LAB').
  // Only fully identified sections are cleared - a row missing its department, year
  // or section says nothing about which timetable it belongs to, and clearing on a
  // partial key would take other sections' classes with it.
  const keys = new Map();
  for (const e of processedEntries) {
    if (e.departmentId === null || !e.studentYear || !e.section) continue;
    const key = {
      program: e.program || 'BTECH',
      departmentId: e.departmentId,
      studentYear: e.studentYear,
      section: e.section,
    };
    keys.set(JSON.stringify(key), key);
  }
  // Asking to replace and then quietly appending is the worst of both: the upload
  // looks saved while the old classes are still there. Say so instead.
  if (!keys.size) {
    throw ApiError.badRequest(
      'Cannot replace: these rows do not say which section they belong to. '
      + 'Set the Year, Dept and Section on every row, or untick "Replace the current '
      + 'timetable for these sections" to add them to what is already saved.');
  }

  const result = await repo.replaceSections([...keys.values()], processedEntries);
  return { ...result, replacedSections: keys.size };
}

module.exports = { list, getById, syncEduPrime, update, create, batchCreate };
