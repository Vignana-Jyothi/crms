const prisma = require('../../config/prisma');

function list({ departmentId, resourceId, dayOfWeek, academicYear, courseCode, section, facultyName, startTime, endTime, studentYear, program }) {
  return prisma.timetable.findMany({
    where: {
      ...(departmentId && { departmentId: Number(departmentId) }),
      ...(resourceId && { resourceId }),
      ...(dayOfWeek && { dayOfWeek }),
      ...(academicYear && { academicYear }),
      ...(courseCode && { courseCode }),
      ...(section && { section }),
      ...(facultyName && { facultyName: { contains: facultyName, mode: 'insensitive' } }),
      ...(startTime && { endTime: { gt: startTime } }),
      ...(endTime && { startTime: { lt: endTime } }),
      ...(studentYear && { studentYear }),
      ...(program && { program }),
    },
    include: {
      resource: {
        select: {
          resourceId: true,
          resourceName: true,
          resourceTypeId: true,
          blockId: true,
          capacityOrAreaSqm: true,
          status: true,
          resourceType: { select: { typeName: true } },
          block: { select: { blockCode: true, blockName: true } },
        },
      },
      department: {
        select: {
          departmentId: true,
          departmentName: true,
          branchCode: true,
        },
      },
    },
    orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
  });
}

function findById(timetableId) {
  return prisma.timetable.findUnique({
    where: { timetableId: Number(timetableId) },
    include: {
      resource: {
        include: {
          resourceType: true,
          block: true,
        },
      },
      department: true,
      uploadedBy: {
        select: { userId: true, name: true, email: true },
      },
    },
  });
}

function create(data) {
  return prisma.timetable.create({ data });
}

function update(timetableId, data) {
  return prisma.timetable.update({
    where: { timetableId: Number(timetableId) },
    data,
  });
}

function batchCreate(dataArray) {
  return prisma.timetable.createMany({
    data: dataArray,
    skipDuplicates: true,
  });
}

/**
 * Replace the timetable of whole sections: clear every class already held for each
 * section key, then insert the new ones. Both happen in one transaction, so a failed
 * insert can never leave a section with no timetable at all.
 *
 * sectionKeys are { program, departmentId, studentYear, section } - the columns the
 * section index is built on. Academic year is deliberately not part of the key: the
 * section views do not filter on it, so a row left behind under an older spelling of
 * the year would still show up as a second class in the same slot.
 */
function replaceSections(sectionKeys, dataArray) {
  return prisma.$transaction(async (tx) => {
    let deleted = 0;
    for (const key of sectionKeys) {
      const { count } = await tx.timetable.deleteMany({ where: key });
      deleted += count;
    }
    const created = await tx.timetable.createMany({ data: dataArray, skipDuplicates: true });
    return { count: created.count, deleted };
  });
}

module.exports = { list, findById, create, update, batchCreate, replaceSections };
