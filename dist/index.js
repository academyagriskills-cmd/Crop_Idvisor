// server/_core/index.ts
import "dotenv/config";
import express2 from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";

// shared/const.ts
var COOKIE_NAME = "app_session_id";
var ONE_YEAR_MS = 1e3 * 60 * 60 * 24 * 365;
var AXIOS_TIMEOUT_MS = 3e4;
var UNAUTHED_ERR_MSG = "Please login (10001)";
var NOT_ADMIN_ERR_MSG = "You do not have required permission (10002)";
var OAUTH_STATE_COOKIE = "__Host-oauth_state";
var decodeOAuthState = (state) => {
  let decoded;
  try {
    decoded = atob(state);
  } catch {
    return { redirectUri: "" };
  }
  try {
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed.redirectUri === "string") return parsed;
  } catch {
  }
  return { redirectUri: decoded };
};

// server/_core/oauth.ts
import { parse as parseCookieHeader2 } from "cookie";

// server/db.ts
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";

// drizzle/schema.ts
import {
  int,
  index,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar
} from "drizzle-orm/mysql-core";
var users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull()
});
var courses = mysqlTable("courses", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description").notNull(),
  credentialName: varchar("credentialName", { length: 240 }).notNull(),
  passMark: int("passMark").notNull(),
  status: mysqlEnum("status", ["draft", "published"]).default("draft").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
});
var courseModules = mysqlTable(
  "courseModules",
  {
    id: int("id").autoincrement().primaryKey(),
    courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 128 }).notNull(),
    title: varchar("title", { length: 240 }).notNull(),
    description: text("description").notNull(),
    sortOrder: int("sortOrder").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("course_module_slug_unique").on(table.courseId, table.slug)]
);
var lessons = mysqlTable(
  "lessons",
  {
    id: int("id").autoincrement().primaryKey(),
    moduleId: int("moduleId").notNull().references(() => courseModules.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 128 }).notNull(),
    title: varchar("title", { length: 240 }).notNull(),
    summary: text("summary").notNull(),
    contentMarkdown: text("contentMarkdown").notNull(),
    durationMinutes: int("durationMinutes").notNull(),
    sortOrder: int("sortOrder").notNull(),
    publishedAt: timestamp("publishedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("module_lesson_slug_unique").on(table.moduleId, table.slug)]
);
var assessments = mysqlTable("assessments", {
  id: int("id").autoincrement().primaryKey(),
  courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
  moduleId: int("moduleId").references(() => courseModules.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 128 }).notNull().unique(),
  kind: mysqlEnum("kind", ["module", "final"]).notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  description: text("description").notNull(),
  passMark: int("passMark").notNull(),
  questionsJson: text("questionsJson").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
});
var courseEnrollments = mysqlTable(
  "courseEnrollments",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseSlug: varchar("courseSlug", { length: 128 }).notNull(),
    status: mysqlEnum("status", ["active", "completed"]).default("active").notNull(),
    enrolledAt: timestamp("enrolledAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("course_enrollment_unique").on(table.userId, table.courseSlug)]
);
var lessonCompletions = mysqlTable(
  "lessonCompletions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseSlug: varchar("courseSlug", { length: 128 }).notNull(),
    lessonId: varchar("lessonId", { length: 128 }).notNull(),
    completedAt: timestamp("completedAt").defaultNow().notNull()
  },
  (table) => [
    uniqueIndex("lesson_completion_unique").on(
      table.userId,
      table.courseSlug,
      table.lessonId
    )
  ]
);
var learnerExerciseProgress = mysqlTable(
  "learnerExerciseProgress",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    exerciseRoute: varchar("exerciseRoute", { length: 160 }).notNull(),
    completedPrompts: int("completedPrompts").default(0).notNull(),
    totalPrompts: int("totalPrompts").notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("learner_exercise_progress_owner_route_unique").on(table.userId, table.exerciseRoute), index("learner_exercise_progress_owner_updated_idx").on(table.userId, table.updatedAt)]
);
var learnerExerciseSummaryShares = mysqlTable(
  "learnerExerciseSummaryShares",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerUserId: int("ownerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    exerciseRoute: varchar("exerciseRoute", { length: 160 }).notNull(),
    sharedAt: timestamp("sharedAt").defaultNow().notNull(),
    reviewedByUserId: int("reviewedByUserId").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewedAt"),
    reviewedReadAt: timestamp("reviewedReadAt"),
    revokedAt: timestamp("revokedAt")
  },
  (table) => [uniqueIndex("learner_exercise_summary_share_owner_route_unique").on(table.ownerUserId, table.exerciseRoute), index("learner_exercise_summary_share_active_idx").on(table.revokedAt, table.sharedAt), index("learner_exercise_summary_share_owner_idx").on(table.ownerUserId, table.revokedAt)]
);
var assessmentAttempts = mysqlTable("assessmentAttempts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  courseSlug: varchar("courseSlug", { length: 128 }).notNull(),
  assessmentId: varchar("assessmentId", { length: 128 }).notNull(),
  score: int("score").notNull(),
  passed: mysqlEnum("passed", ["yes", "no"]).notNull(),
  answersJson: text("answersJson").notNull(),
  submittedAt: timestamp("submittedAt").defaultNow().notNull()
});
var timedAssessmentSessions = mysqlTable(
  "timedAssessmentSessions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseSlug: varchar("courseSlug", { length: 128 }).notNull(),
    assessmentId: varchar("assessmentId", { length: 128 }).notNull(),
    timeLimitSeconds: int("timeLimitSeconds").notNull(),
    startedAt: timestamp("startedAt").defaultNow().notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    submittedAt: timestamp("submittedAt")
  },
  (table) => [index("timed_assessment_session_owner_idx").on(table.userId, table.assessmentId, table.submittedAt, table.expiresAt)]
);
var caseConferenceSlots = mysqlTable(
  "caseConferenceSlots",
  {
    id: int("id").autoincrement().primaryKey(),
    facilitatorUserId: int("facilitatorUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 160 }).notNull(),
    startsAt: timestamp("startsAt").notNull(),
    endsAt: timestamp("endsAt").notNull(),
    capacity: int("capacity").notNull(),
    reservedCount: int("reservedCount").default(0).notNull(),
    preparationNotes: text("preparationNotes"),
    preparationMaterialsJson: text("preparationMaterialsJson"),
    status: mysqlEnum("status", ["open", "cancelled"]).default("open").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [index("case_conference_slot_open_idx").on(table.status, table.startsAt), index("case_conference_facilitator_idx").on(table.facilitatorUserId, table.startsAt)]
);
var caseConferenceReservations = mysqlTable(
  "caseConferenceReservations",
  {
    id: int("id").autoincrement().primaryKey(),
    slotId: int("slotId").notNull().references(() => caseConferenceSlots.id, { onDelete: "cascade" }),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    status: mysqlEnum("status", ["booked", "cancelled"]).default("booked").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    cancelledAt: timestamp("cancelledAt")
  },
  (table) => [uniqueIndex("case_conference_slot_learner_unique").on(table.slotId, table.userId), index("case_conference_learner_booking_idx").on(table.userId, table.status, table.slotId)]
);
var assessmentTimeLimitOverrides = mysqlTable(
  "assessmentTimeLimitOverrides",
  {
    id: int("id").autoincrement().primaryKey(),
    assessmentId: varchar("assessmentId", { length: 128 }).notNull(),
    timeLimitSeconds: int("timeLimitSeconds").notNull(),
    updatedByUserId: int("updatedByUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("assessment_time_limit_assessment_unique").on(table.assessmentId)]
);
var certificates = mysqlTable(
  "certificates",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseSlug: varchar("courseSlug", { length: 128 }).notNull(),
    credentialId: varchar("credentialId", { length: 96 }).notNull().unique(),
    recipientName: varchar("recipientName", { length: 240 }).notNull(),
    finalScore: int("finalScore").notNull(),
    issuedAt: timestamp("issuedAt").defaultNow().notNull()
  },
  (table) => [uniqueIndex("certificate_course_user_unique").on(table.userId, table.courseSlug)]
);
var fieldRecords = mysqlTable(
  "fieldRecords",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    templateId: varchar("templateId", { length: 96 }).notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    payloadJson: text("payloadJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [index("field_record_owner_template_updated_idx").on(table.userId, table.templateId, table.updatedAt)]
);
var scenarioAttempts = mysqlTable(
  "scenarioAttempts",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    moduleId: varchar("moduleId", { length: 128 }).notNull(),
    scenarioId: varchar("scenarioId", { length: 128 }).notNull(),
    score: int("score").notNull(),
    passed: mysqlEnum("passed", ["yes", "no"]).notNull(),
    answersJson: text("answersJson").notNull(),
    submittedAt: timestamp("submittedAt").defaultNow().notNull()
  },
  (table) => [index("scenario_attempt_owner_scenario_idx").on(table.userId, table.scenarioId, table.submittedAt)]
);
var learnerReflections = mysqlTable(
  "learnerReflections",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    focus: varchar("focus", { length: 96 }).notNull(),
    reflection: text("reflection").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("learner_reflection_owner_focus_unique").on(table.userId, table.focus)]
);
var fieldRecordReviewShares = mysqlTable(
  "fieldRecordReviewShares",
  {
    id: int("id").autoincrement().primaryKey(),
    recordId: int("recordId").notNull().references(() => fieldRecords.id, { onDelete: "cascade" }),
    ownerUserId: int("ownerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    shareToken: varchar("shareToken", { length: 64 }).notNull().unique(),
    reviewerName: varchar("reviewerName", { length: 160 }),
    reviewComment: text("reviewComment"),
    reviewedAt: timestamp("reviewedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    revokedAt: timestamp("revokedAt")
  },
  (table) => [index("field_record_share_owner_record_idx").on(table.ownerUserId, table.recordId, table.revokedAt)]
);
var fieldInquiryDecisions = mysqlTable(
  "fieldInquiryDecisions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    moduleId: varchar("moduleId", { length: 128 }).notNull(),
    payloadJson: text("payloadJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("field_inquiry_decision_owner_module_unique").on(table.userId, table.moduleId)]
);
var fieldInquiryPeerShares = mysqlTable(
  "fieldInquiryPeerShares",
  {
    id: int("id").autoincrement().primaryKey(),
    decisionId: int("decisionId").notNull().references(() => fieldInquiryDecisions.id, { onDelete: "cascade" }),
    ownerUserId: int("ownerUserId").notNull().references(() => users.id, { onDelete: "cascade" }),
    shareToken: varchar("shareToken", { length: 64 }).notNull().unique(),
    pairLabel: varchar("pairLabel", { length: 80 }),
    reviewerUserId: int("reviewerUserId").references(() => users.id, { onDelete: "set null" }),
    reviewerName: varchar("reviewerName", { length: 160 }),
    feedbackJson: text("feedbackJson"),
    reviewedAt: timestamp("reviewedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    revokedAt: timestamp("revokedAt")
  },
  (table) => [index("field_inquiry_peer_share_owner_decision_idx").on(table.ownerUserId, table.decisionId, table.revokedAt)]
);
var fieldInquiryPeerReflections = mysqlTable(
  "fieldInquiryPeerReflections",
  {
    id: int("id").autoincrement().primaryKey(),
    shareId: int("shareId").notNull().references(() => fieldInquiryPeerShares.id, { onDelete: "cascade" }),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    payloadJson: text("payloadJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("field_inquiry_peer_reflection_owner_share_unique").on(table.userId, table.shareId)]
);
var cropDiagnosisAnnotationReviews = mysqlTable(
  "cropDiagnosisAnnotationReviews",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    payloadJson: text("payloadJson").notNull(),
    status: mysqlEnum("status", ["submitted", "reviewed", "revision_requested"]).default("submitted").notNull(),
    supervisorUserId: int("supervisorUserId").references(() => users.id, { onDelete: "set null" }),
    supervisorName: varchar("supervisorName", { length: 160 }),
    feedback: text("feedback"),
    feedbackReadAt: timestamp("feedbackReadAt"),
    submittedAt: timestamp("submittedAt").defaultNow().notNull(),
    reviewedAt: timestamp("reviewedAt"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [
    index("annotation_review_learner_submitted_idx").on(table.userId, table.submittedAt),
    index("annotation_review_status_submitted_idx").on(table.status, table.submittedAt)
  ]
);
var competencyAssessments = mysqlTable(
  "competencyAssessments",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    moduleId: varchar("moduleId", { length: 128 }).notNull(),
    revisionOfAssessmentId: int("revisionOfAssessmentId").references(() => competencyAssessments.id, { onDelete: "set null" }),
    payloadJson: text("payloadJson").notNull(),
    status: mysqlEnum("status", ["submitted", "scored", "revision_requested"]).default("submitted").notNull(),
    scorecardJson: text("scorecardJson"),
    supervisorUserId: int("supervisorUserId").references(() => users.id, { onDelete: "set null" }),
    supervisorName: varchar("supervisorName", { length: 160 }),
    feedback: text("feedback"),
    feedbackReadAt: timestamp("feedbackReadAt"),
    submittedAt: timestamp("submittedAt").defaultNow().notNull(),
    reviewedAt: timestamp("reviewedAt"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [
    index("competency_assessment_learner_module_idx").on(table.userId, table.moduleId, table.submittedAt),
    index("competency_assessment_status_submitted_idx").on(table.status, table.submittedAt),
    uniqueIndex("competency_assessment_learner_revision_unique").on(table.userId, table.revisionOfAssessmentId)
  ]
);
var fieldPracticumEntries = mysqlTable(
  "fieldPracticumEntries",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 160 }).notNull(),
    payloadJson: text("payloadJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [index("field_practicum_owner_updated_idx").on(table.userId, table.updatedAt)]
);
var capstoneSubmissions = mysqlTable(
  "capstoneSubmissions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
    capstoneId: varchar("capstoneId", { length: 128 }).notNull(),
    payloadJson: text("payloadJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => [uniqueIndex("capstone_submission_owner_case_unique").on(table.userId, table.capstoneId)]
);

// server/_core/env.ts
var ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? ""
};

// shared/scorecardReflections.ts
var scorecardReflectionRequirements = {
  minimumResponseLength: 30,
  maximumResponseLength: 1800,
  nonGatingBoundary: "This reflection supports developmental learning from a supervisor scorecard. It does not change formal assessment scores, sequential gates, certification, or any authorised referral boundary."
};
function scorecardReflectionFocus(assessmentId) {
  return `scorecard-reflection:${assessmentId}`;
}
function parseScorecardReflection(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (typeof parsed.feedbackObservation !== "string" || typeof parsed.revisedAction !== "string" || typeof parsed.nextEvidence !== "string") return null;
    return { feedbackObservation: parsed.feedbackObservation, revisedAction: parsed.revisedAction, nextEvidence: parsed.nextEvidence };
  } catch {
    return null;
  }
}

// server/db.ts
function parseCaseConferenceMaterials(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.name === "string" && typeof item.key === "string" && typeof item.url === "string" && typeof item.contentType === "string" && typeof item.sizeBytes === "number");
  } catch {
    return [];
  }
}
function projectCaseConferenceSlotForLearner(slot, isBooked) {
  return {
    id: slot.id,
    title: slot.title,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    capacity: slot.capacity,
    reservedCount: slot.reservedCount,
    status: slot.status,
    isBooked,
    ...isBooked ? { preparation: { notes: slot.preparationNotes, materials: parseCaseConferenceMaterials(slot.preparationMaterialsJson) } } : {}
  };
}
var _db = null;
async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}
async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available.");
  return db;
}
async function listCaseConferenceSlotsForLearner(userId) {
  const db = await requireDb();
  const slots = await db.select().from(caseConferenceSlots).where(and(eq(caseConferenceSlots.status, "open"), gt(caseConferenceSlots.startsAt, /* @__PURE__ */ new Date()))).orderBy(caseConferenceSlots.startsAt);
  if (!slots.length) return [];
  const reservations = await db.select().from(caseConferenceReservations).where(and(eq(caseConferenceReservations.userId, userId), inArray(caseConferenceReservations.slotId, slots.map((slot) => slot.id))));
  const bookedIds = new Set(reservations.filter((reservation) => reservation.status === "booked").map((reservation) => reservation.slotId));
  return slots.map((slot) => projectCaseConferenceSlotForLearner(slot, bookedIds.has(slot.id)));
}
async function listCaseConferenceSlotsForAdmin() {
  const db = await requireDb();
  const slots = await db.select().from(caseConferenceSlots).orderBy(desc(caseConferenceSlots.startsAt));
  if (!slots.length) return [];
  const reservations = await db.select({ id: caseConferenceReservations.id, slotId: caseConferenceReservations.slotId, status: caseConferenceReservations.status, createdAt: caseConferenceReservations.createdAt, cancelledAt: caseConferenceReservations.cancelledAt, learnerName: users.name, learnerEmail: users.email }).from(caseConferenceReservations).innerJoin(users, eq(caseConferenceReservations.userId, users.id)).where(inArray(caseConferenceReservations.slotId, slots.map((slot) => slot.id)));
  return slots.map((slot) => ({
    id: slot.id,
    facilitatorUserId: slot.facilitatorUserId,
    title: slot.title,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt,
    capacity: slot.capacity,
    reservedCount: slot.reservedCount,
    status: slot.status,
    isBooked: false,
    preparation: { notes: slot.preparationNotes, materials: parseCaseConferenceMaterials(slot.preparationMaterialsJson) },
    reservations: reservations.filter((reservation) => reservation.slotId === slot.id).map(({ slotId: _slotId, ...reservation }) => ({ ...reservation, learnerName: reservation.learnerName || "Learner" }))
  }));
}
async function createCaseConferenceSlot(input) {
  const db = await requireDb();
  if (input.startsAt <= /* @__PURE__ */ new Date() || input.endsAt <= input.startsAt) throw new Error("Choose a future start time and an end time after the start.");
  if (input.capacity < 1 || input.capacity > 24) throw new Error("Conference capacity must be between 1 and 24 learners.");
  const result = await db.insert(caseConferenceSlots).values({ ...input, status: "open", reservedCount: 0 });
  return Number(result[0].insertId);
}
async function cancelCaseConferenceSlot(adminUserId, slotId) {
  const db = await requireDb();
  const slot = (await db.select().from(caseConferenceSlots).where(eq(caseConferenceSlots.id, slotId)).limit(1))[0];
  if (!slot) throw new Error("Conference slot not found.");
  if (slot.facilitatorUserId !== adminUserId) throw new Error("Only the facilitator who created this slot can cancel it.");
  await db.update(caseConferenceSlots).set({ status: "cancelled" }).where(eq(caseConferenceSlots.id, slotId));
}
async function saveCaseConferencePreparation(input) {
  const db = await requireDb();
  const slot = (await db.select().from(caseConferenceSlots).where(eq(caseConferenceSlots.id, input.slotId)).limit(1))[0];
  if (!slot) throw new Error("Conference slot not found.");
  if (slot.facilitatorUserId !== input.facilitatorUserId) throw new Error("Only the facilitator who created this slot can edit its preparation content.");
  await db.update(caseConferenceSlots).set({ preparationNotes: input.notes, preparationMaterialsJson: JSON.stringify(input.materials) }).where(eq(caseConferenceSlots.id, input.slotId));
}
async function assertCaseConferenceSlotFacilitator(facilitatorUserId, slotId) {
  const db = await requireDb();
  const slot = (await db.select().from(caseConferenceSlots).where(eq(caseConferenceSlots.id, slotId)).limit(1))[0];
  if (!slot || slot.facilitatorUserId !== facilitatorUserId) throw new Error("Only the facilitator who created this slot can add preparation materials.");
  return slot;
}
async function reserveCaseConferenceSlot(userId, slotId) {
  const db = await requireDb();
  const slot = (await db.select().from(caseConferenceSlots).where(eq(caseConferenceSlots.id, slotId)).limit(1))[0];
  if (!slot || slot.status !== "open" || slot.startsAt <= /* @__PURE__ */ new Date()) throw new Error("This conference slot is no longer available.");
  const existing = (await db.select().from(caseConferenceReservations).where(and(eq(caseConferenceReservations.slotId, slotId), eq(caseConferenceReservations.userId, userId))).limit(1))[0];
  if (existing?.status === "booked") throw new Error("You already reserved this conference slot.");
  if (slot.reservedCount >= slot.capacity) throw new Error("This conference is fully booked.");
  if (existing) {
    await db.update(caseConferenceReservations).set({ status: "booked", cancelledAt: null }).where(eq(caseConferenceReservations.id, existing.id));
  } else {
    await db.insert(caseConferenceReservations).values({ slotId, userId, status: "booked" });
  }
  await db.update(caseConferenceSlots).set({ reservedCount: sql`${caseConferenceSlots.reservedCount} + 1` }).where(eq(caseConferenceSlots.id, slotId));
}
async function cancelCaseConferenceReservation(userId, slotId) {
  const db = await requireDb();
  const slot = (await db.select().from(caseConferenceSlots).where(eq(caseConferenceSlots.id, slotId)).limit(1))[0];
  if (!slot || slot.startsAt <= /* @__PURE__ */ new Date()) throw new Error("This conference can no longer be cancelled online.");
  const reservation = (await db.select().from(caseConferenceReservations).where(and(eq(caseConferenceReservations.slotId, slotId), eq(caseConferenceReservations.userId, userId), eq(caseConferenceReservations.status, "booked"))).limit(1))[0];
  if (!reservation) throw new Error("You do not have an active reservation for this conference.");
  await db.update(caseConferenceReservations).set({ status: "cancelled", cancelledAt: /* @__PURE__ */ new Date() }).where(eq(caseConferenceReservations.id, reservation.id));
  await db.update(caseConferenceSlots).set({ reservedCount: sql`GREATEST(0, ${caseConferenceSlots.reservedCount} - 1)` }).where(eq(caseConferenceSlots.id, slotId));
}
async function upsertUser(user) {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;
  const values = { openId: user.openId };
  const updateSet = {};
  const textFields = ["name", "email", "loginMethod"];
  textFields.forEach((field) => {
    if (user[field] !== void 0) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
    }
  });
  values.lastSignedIn = user.lastSignedIn ?? /* @__PURE__ */ new Date();
  updateSet.lastSignedIn = values.lastSignedIn;
  if (user.role !== void 0) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}
async function getUserByOpenId(openId) {
  const db = await getDb();
  if (!db) return void 0;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}
async function enrollLearner(userId, courseSlug) {
  const db = await requireDb();
  await db.insert(courseEnrollments).values({ userId, courseSlug }).onDuplicateKeyUpdate({ set: { updatedAt: /* @__PURE__ */ new Date() } });
}
async function getLearningRecords(userId, courseSlug) {
  const db = await requireDb();
  const [enrollmentRows, completionRows, attemptRows, certificateRows] = await Promise.all([
    db.select().from(courseEnrollments).where(and(eq(courseEnrollments.userId, userId), eq(courseEnrollments.courseSlug, courseSlug))).limit(1),
    db.select().from(lessonCompletions).where(and(eq(lessonCompletions.userId, userId), eq(lessonCompletions.courseSlug, courseSlug))),
    db.select().from(assessmentAttempts).where(and(eq(assessmentAttempts.userId, userId), eq(assessmentAttempts.courseSlug, courseSlug))).orderBy(desc(assessmentAttempts.submittedAt)),
    db.select().from(certificates).where(and(eq(certificates.userId, userId), eq(certificates.courseSlug, courseSlug))).limit(1)
  ]);
  return {
    enrollment: enrollmentRows[0] ?? null,
    completions: completionRows,
    attempts: attemptRows,
    certificate: certificateRows[0] ?? null
  };
}
async function markLessonComplete(userId, courseSlug, lessonId) {
  const db = await requireDb();
  await db.insert(lessonCompletions).values({ userId, courseSlug, lessonId }).onDuplicateKeyUpdate({ set: { completedAt: /* @__PURE__ */ new Date() } });
}
async function listLearnerExerciseProgress(userId) {
  const db = await requireDb();
  return db.select().from(learnerExerciseProgress).where(eq(learnerExerciseProgress.userId, userId)).orderBy(desc(learnerExerciseProgress.updatedAt));
}
async function mergeLearnerExerciseProgress(input) {
  const db = await requireDb();
  for (const entry of input.progress) {
    const existing = await db.select().from(learnerExerciseProgress).where(and(eq(learnerExerciseProgress.userId, input.userId), eq(learnerExerciseProgress.exerciseRoute, entry.exerciseRoute))).limit(1);
    const current = existing[0];
    const completedPrompts = Math.min(entry.totalPrompts, Math.max(entry.completedPrompts, current?.completedPrompts ?? 0));
    const changed = !current || current.completedPrompts !== completedPrompts || current.totalPrompts !== entry.totalPrompts;
    if (!current) {
      await db.insert(learnerExerciseProgress).values({ userId: input.userId, exerciseRoute: entry.exerciseRoute, completedPrompts, totalPrompts: entry.totalPrompts });
    } else if (changed) {
      await db.update(learnerExerciseProgress).set({ completedPrompts, totalPrompts: entry.totalPrompts, updatedAt: /* @__PURE__ */ new Date() }).where(eq(learnerExerciseProgress.id, current.id));
    }
    if (changed) {
      await db.update(learnerExerciseSummaryShares).set({ reviewedAt: null, reviewedByUserId: null, reviewedReadAt: null }).where(and(
        eq(learnerExerciseSummaryShares.ownerUserId, input.userId),
        eq(learnerExerciseSummaryShares.exerciseRoute, entry.exerciseRoute),
        isNull(learnerExerciseSummaryShares.revokedAt)
      ));
    }
  }
  return listLearnerExerciseProgress(input.userId);
}
async function listLearnerExerciseSummaryShares(ownerUserId) {
  const db = await requireDb();
  return db.select({
    id: learnerExerciseSummaryShares.id,
    exerciseRoute: learnerExerciseSummaryShares.exerciseRoute,
    sharedAt: learnerExerciseSummaryShares.sharedAt,
    reviewedAt: learnerExerciseSummaryShares.reviewedAt,
    reviewedReadAt: learnerExerciseSummaryShares.reviewedReadAt,
    revokedAt: learnerExerciseSummaryShares.revokedAt,
    completedPrompts: learnerExerciseProgress.completedPrompts,
    totalPrompts: learnerExerciseProgress.totalPrompts
  }).from(learnerExerciseSummaryShares).leftJoin(learnerExerciseProgress, and(
    eq(learnerExerciseProgress.userId, learnerExerciseSummaryShares.ownerUserId),
    eq(learnerExerciseProgress.exerciseRoute, learnerExerciseSummaryShares.exerciseRoute)
  )).where(eq(learnerExerciseSummaryShares.ownerUserId, ownerUserId)).orderBy(desc(learnerExerciseSummaryShares.sharedAt));
}
async function shareLearnerExerciseSummary(ownerUserId, exerciseRoute) {
  const db = await requireDb();
  const progress = await db.select().from(learnerExerciseProgress).where(and(eq(learnerExerciseProgress.userId, ownerUserId), eq(learnerExerciseProgress.exerciseRoute, exerciseRoute))).limit(1);
  if (!progress[0]) return null;
  await db.insert(learnerExerciseSummaryShares).values({ ownerUserId, exerciseRoute }).onDuplicateKeyUpdate({ set: { sharedAt: /* @__PURE__ */ new Date(), revokedAt: null, reviewedAt: null, reviewedByUserId: null, reviewedReadAt: null } });
  const shares = await listLearnerExerciseSummaryShares(ownerUserId);
  return shares.find((share) => share.exerciseRoute === exerciseRoute && !share.revokedAt) ?? null;
}
async function revokeLearnerExerciseSummaryShare(ownerUserId, id) {
  const db = await requireDb();
  const result = await db.update(learnerExerciseSummaryShares).set({ revokedAt: /* @__PURE__ */ new Date() }).where(and(
    eq(learnerExerciseSummaryShares.id, id),
    eq(learnerExerciseSummaryShares.ownerUserId, ownerUserId),
    isNull(learnerExerciseSummaryShares.revokedAt)
  ));
  return result[0].affectedRows > 0;
}
async function acknowledgeLearnerExerciseSummaryShare(facilitatorUserId, id) {
  const db = await requireDb();
  const result = await db.update(learnerExerciseSummaryShares).set({ reviewedByUserId: facilitatorUserId, reviewedAt: /* @__PURE__ */ new Date(), reviewedReadAt: null }).where(and(eq(learnerExerciseSummaryShares.id, id), isNull(learnerExerciseSummaryShares.revokedAt)));
  return result[0].affectedRows > 0;
}
async function listUnreadReviewedLearnerExerciseSummaries(ownerUserId) {
  const db = await requireDb();
  return db.select({ id: learnerExerciseSummaryShares.id, exerciseRoute: learnerExerciseSummaryShares.exerciseRoute, reviewedAt: learnerExerciseSummaryShares.reviewedAt }).from(learnerExerciseSummaryShares).where(and(
    eq(learnerExerciseSummaryShares.ownerUserId, ownerUserId),
    isNull(learnerExerciseSummaryShares.revokedAt),
    isNotNull(learnerExerciseSummaryShares.reviewedAt),
    isNull(learnerExerciseSummaryShares.reviewedReadAt)
  )).orderBy(desc(learnerExerciseSummaryShares.reviewedAt));
}
async function markReviewedLearnerExerciseSummariesRead(ownerUserId, ids) {
  const conditions = [
    eq(learnerExerciseSummaryShares.ownerUserId, ownerUserId),
    isNull(learnerExerciseSummaryShares.revokedAt),
    isNotNull(learnerExerciseSummaryShares.reviewedAt),
    isNull(learnerExerciseSummaryShares.reviewedReadAt)
  ];
  if (ids?.length) conditions.push(inArray(learnerExerciseSummaryShares.id, ids));
  const db = await requireDb();
  const result = await db.update(learnerExerciseSummaryShares).set({ reviewedReadAt: /* @__PURE__ */ new Date() }).where(and(...conditions));
  return result[0].affectedRows;
}
async function listActiveLearnerExerciseSummarySharesForFacilitator() {
  const db = await requireDb();
  return db.select({
    id: learnerExerciseSummaryShares.id,
    learnerId: learnerExerciseSummaryShares.ownerUserId,
    learnerName: users.name,
    learnerEmail: users.email,
    exerciseRoute: learnerExerciseSummaryShares.exerciseRoute,
    sharedAt: learnerExerciseSummaryShares.sharedAt,
    reviewedAt: learnerExerciseSummaryShares.reviewedAt,
    completedPrompts: learnerExerciseProgress.completedPrompts,
    totalPrompts: learnerExerciseProgress.totalPrompts
  }).from(learnerExerciseSummaryShares).innerJoin(users, eq(users.id, learnerExerciseSummaryShares.ownerUserId)).innerJoin(learnerExerciseProgress, and(
    eq(learnerExerciseProgress.userId, learnerExerciseSummaryShares.ownerUserId),
    eq(learnerExerciseProgress.exerciseRoute, learnerExerciseSummaryShares.exerciseRoute)
  )).where(isNull(learnerExerciseSummaryShares.revokedAt)).orderBy(desc(learnerExerciseSummaryShares.sharedAt));
}
async function recordAssessmentAttempt(input) {
  const db = await requireDb();
  await db.insert(assessmentAttempts).values({
    userId: input.userId,
    courseSlug: input.courseSlug,
    assessmentId: input.assessmentId,
    score: input.score,
    passed: input.passed ? "yes" : "no",
    answersJson: JSON.stringify(input.answers)
  });
}
async function startTimedAssessmentSession(input) {
  const db = await requireDb();
  const activeRows = await db.select().from(timedAssessmentSessions).where(and(
    eq(timedAssessmentSessions.userId, input.userId),
    eq(timedAssessmentSessions.courseSlug, input.courseSlug),
    eq(timedAssessmentSessions.assessmentId, input.assessmentId),
    isNull(timedAssessmentSessions.submittedAt)
  )).orderBy(desc(timedAssessmentSessions.startedAt)).limit(1);
  const active = activeRows[0];
  if (active && active.expiresAt.getTime() > Date.now()) return active;
  const startedAt = /* @__PURE__ */ new Date();
  const expiresAt = new Date(startedAt.getTime() + input.timeLimitSeconds * 1e3);
  const result = await db.insert(timedAssessmentSessions).values({
    userId: input.userId,
    courseSlug: input.courseSlug,
    assessmentId: input.assessmentId,
    timeLimitSeconds: input.timeLimitSeconds,
    startedAt,
    expiresAt
  });
  const rows = await db.select().from(timedAssessmentSessions).where(eq(timedAssessmentSessions.id, Number(result[0].insertId))).limit(1);
  if (!rows[0]) throw new Error("Timed assessment session could not be created.");
  return rows[0];
}
async function consumeUnexpiredTimedAssessmentSession(input) {
  const db = await requireDb();
  const now = /* @__PURE__ */ new Date();
  const result = await db.update(timedAssessmentSessions).set({ submittedAt: now }).where(and(
    eq(timedAssessmentSessions.id, input.id),
    eq(timedAssessmentSessions.userId, input.userId),
    eq(timedAssessmentSessions.courseSlug, input.courseSlug),
    eq(timedAssessmentSessions.assessmentId, input.assessmentId),
    isNull(timedAssessmentSessions.submittedAt),
    gt(timedAssessmentSessions.expiresAt, now)
  ));
  return result[0].affectedRows > 0;
}
async function getAssessmentTimeLimitOverride(assessmentId) {
  const db = await requireDb();
  const rows = await db.select().from(assessmentTimeLimitOverrides).where(eq(assessmentTimeLimitOverrides.assessmentId, assessmentId)).limit(1);
  return rows[0] ?? null;
}
async function listAssessmentTimeLimitOverrides() {
  const db = await requireDb();
  return db.select().from(assessmentTimeLimitOverrides).orderBy(assessmentTimeLimitOverrides.assessmentId);
}
async function saveAssessmentTimeLimitOverride(input) {
  const db = await requireDb();
  await db.insert(assessmentTimeLimitOverrides).values(input).onDuplicateKeyUpdate({ set: { timeLimitSeconds: input.timeLimitSeconds, updatedByUserId: input.updatedByUserId, updatedAt: /* @__PURE__ */ new Date() } });
  const rows = await db.select().from(assessmentTimeLimitOverrides).where(eq(assessmentTimeLimitOverrides.assessmentId, input.assessmentId)).limit(1);
  return rows[0] ?? null;
}
async function clearAssessmentTimeLimitOverride(assessmentId) {
  const db = await requireDb();
  const result = await db.delete(assessmentTimeLimitOverrides).where(eq(assessmentTimeLimitOverrides.assessmentId, assessmentId));
  return result[0].affectedRows > 0;
}
async function issueCertificateIfNeeded(input) {
  const db = await requireDb();
  const existing = await db.select().from(certificates).where(and(eq(certificates.userId, input.userId), eq(certificates.courseSlug, input.courseSlug))).limit(1);
  if (existing[0]) return { certificate: existing[0], newlyIssued: false };
  const credentialId = `CCA-${(/* @__PURE__ */ new Date()).getFullYear()}-${input.userId.toString().padStart(4, "0")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const certificate = {
    userId: input.userId,
    courseSlug: input.courseSlug,
    credentialId,
    recipientName: input.recipientName.trim() || "Crop Advisor Learner",
    finalScore: input.finalScore
  };
  await db.insert(certificates).values(certificate);
  await db.update(courseEnrollments).set({ status: "completed", updatedAt: /* @__PURE__ */ new Date() }).where(and(eq(courseEnrollments.userId, input.userId), eq(courseEnrollments.courseSlug, input.courseSlug)));
  const issued = await db.select().from(certificates).where(eq(certificates.credentialId, credentialId)).limit(1);
  return { certificate: issued[0], newlyIssued: true };
}
function toStoredFieldRecord(record) {
  return { ...record, payload: JSON.parse(record.payloadJson) };
}
async function listFieldRecords(userId, templateId) {
  const db = await requireDb();
  return db.select({
    id: fieldRecords.id,
    title: fieldRecords.title,
    templateId: fieldRecords.templateId,
    createdAt: fieldRecords.createdAt,
    updatedAt: fieldRecords.updatedAt
  }).from(fieldRecords).where(and(eq(fieldRecords.userId, userId), eq(fieldRecords.templateId, templateId))).orderBy(desc(fieldRecords.updatedAt));
}
async function getFieldRecord(userId, id) {
  const db = await requireDb();
  const rows = await db.select().from(fieldRecords).where(and(eq(fieldRecords.id, id), eq(fieldRecords.userId, userId))).limit(1);
  return rows[0] ? toStoredFieldRecord(rows[0]) : null;
}
async function getFieldRecordsForOwner(userId, ids) {
  const uniqueIds = Array.from(new Set(ids));
  if (uniqueIds.length !== 2) return null;
  const db = await requireDb();
  const rows = await db.select().from(fieldRecords).where(and(eq(fieldRecords.userId, userId), inArray(fieldRecords.id, uniqueIds)));
  if (rows.length !== uniqueIds.length) return null;
  const recordsById = new Map(rows.map((record) => [record.id, toStoredFieldRecord(record)]));
  return uniqueIds.map((id) => recordsById.get(id));
}
async function saveFieldRecord(input) {
  const db = await requireDb();
  const values = {
    templateId: input.templateId,
    title: input.title,
    payloadJson: JSON.stringify(input.payload),
    updatedAt: /* @__PURE__ */ new Date()
  };
  if (input.id) {
    const result2 = await db.update(fieldRecords).set(values).where(and(eq(fieldRecords.id, input.id), eq(fieldRecords.userId, input.userId)));
    if (result2[0].affectedRows === 0) return null;
    return getFieldRecord(input.userId, input.id);
  }
  const result = await db.insert(fieldRecords).values({ userId: input.userId, ...values });
  return getFieldRecord(input.userId, Number(result[0].insertId));
}
async function deleteFieldRecord(userId, id) {
  const db = await requireDb();
  const result = await db.delete(fieldRecords).where(and(eq(fieldRecords.id, id), eq(fieldRecords.userId, userId)));
  return result[0].affectedRows > 0;
}
async function listAllFieldRecords(userId) {
  const db = await requireDb();
  return db.select({
    id: fieldRecords.id,
    title: fieldRecords.title,
    templateId: fieldRecords.templateId,
    createdAt: fieldRecords.createdAt,
    updatedAt: fieldRecords.updatedAt
  }).from(fieldRecords).where(eq(fieldRecords.userId, userId)).orderBy(desc(fieldRecords.updatedAt));
}
async function recordScenarioAttempt(input) {
  const db = await requireDb();
  await db.insert(scenarioAttempts).values({
    userId: input.userId,
    moduleId: input.moduleId,
    scenarioId: input.scenarioId,
    score: input.score,
    passed: input.passed ? "yes" : "no",
    answersJson: JSON.stringify(input.answers)
  });
}
async function listScenarioAttempts(userId) {
  const db = await requireDb();
  return db.select().from(scenarioAttempts).where(eq(scenarioAttempts.userId, userId)).orderBy(desc(scenarioAttempts.submittedAt));
}
async function listLearnerReflections(userId) {
  const db = await requireDb();
  return db.select().from(learnerReflections).where(eq(learnerReflections.userId, userId)).orderBy(desc(learnerReflections.updatedAt));
}
async function upsertLearnerReflection(input) {
  const db = await requireDb();
  await db.insert(learnerReflections).values(input).onDuplicateKeyUpdate({ set: { reflection: input.reflection, updatedAt: /* @__PURE__ */ new Date() } });
  const rows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, input.userId), eq(learnerReflections.focus, input.focus))).limit(1);
  return rows[0];
}
async function createFieldRecordReviewShare(input) {
  const record = await getFieldRecord(input.ownerUserId, input.recordId);
  if (!record) return null;
  const db = await requireDb();
  const shareToken = crypto.randomUUID().replace(/-/g, "");
  const result = await db.insert(fieldRecordReviewShares).values({
    recordId: input.recordId,
    ownerUserId: input.ownerUserId,
    shareToken,
    reviewerName: input.reviewerName?.trim() || null
  });
  const rows = await db.select().from(fieldRecordReviewShares).where(eq(fieldRecordReviewShares.id, Number(result[0].insertId))).limit(1);
  return rows[0] ?? null;
}
async function listFieldRecordReviewShares(ownerUserId, recordId) {
  const record = await getFieldRecord(ownerUserId, recordId);
  if (!record) return null;
  const db = await requireDb();
  return db.select().from(fieldRecordReviewShares).where(and(eq(fieldRecordReviewShares.ownerUserId, ownerUserId), eq(fieldRecordReviewShares.recordId, recordId))).orderBy(desc(fieldRecordReviewShares.createdAt));
}
async function revokeFieldRecordReviewShare(ownerUserId, id) {
  const db = await requireDb();
  const result = await db.update(fieldRecordReviewShares).set({ revokedAt: /* @__PURE__ */ new Date() }).where(and(eq(fieldRecordReviewShares.id, id), eq(fieldRecordReviewShares.ownerUserId, ownerUserId), isNull(fieldRecordReviewShares.revokedAt)));
  return result[0].affectedRows > 0;
}
async function getActiveFieldRecordReviewShare(shareToken) {
  const db = await requireDb();
  const shares = await db.select().from(fieldRecordReviewShares).where(and(eq(fieldRecordReviewShares.shareToken, shareToken), isNull(fieldRecordReviewShares.revokedAt))).limit(1);
  const share = shares[0];
  if (!share) return null;
  const record = await getFieldRecord(share.ownerUserId, share.recordId);
  return record ? { share, record } : null;
}
async function submitFieldRecordReview(input) {
  const db = await requireDb();
  const result = await db.update(fieldRecordReviewShares).set({ reviewerName: input.reviewerName, reviewComment: input.reviewComment, reviewedAt: /* @__PURE__ */ new Date() }).where(and(eq(fieldRecordReviewShares.shareToken, input.shareToken), isNull(fieldRecordReviewShares.revokedAt)));
  return result[0].affectedRows > 0;
}
function toStoredFieldInquiryDecision(entry) {
  return { ...entry, payload: JSON.parse(entry.payloadJson) };
}
function toStoredFieldInquiryPeerShare(entry) {
  return { ...entry, feedback: entry.feedbackJson ? JSON.parse(entry.feedbackJson) : null };
}
function toStoredFieldInquiryPeerReflection(entry) {
  return { ...entry, payload: JSON.parse(entry.payloadJson) };
}
async function upsertFieldInquiryDecision(input) {
  const db = await requireDb();
  const existingRows = await db.select().from(fieldInquiryDecisions).where(and(eq(fieldInquiryDecisions.userId, input.userId), eq(fieldInquiryDecisions.moduleId, input.moduleId))).limit(1);
  await db.insert(fieldInquiryDecisions).values({ userId: input.userId, moduleId: input.moduleId, payloadJson: JSON.stringify(input.payload) }).onDuplicateKeyUpdate({ set: { payloadJson: JSON.stringify(input.payload), updatedAt: /* @__PURE__ */ new Date() } });
  if (existingRows[0]) {
    await db.update(fieldInquiryPeerShares).set({ revokedAt: /* @__PURE__ */ new Date() }).where(and(eq(fieldInquiryPeerShares.ownerUserId, input.userId), eq(fieldInquiryPeerShares.decisionId, existingRows[0].id), isNull(fieldInquiryPeerShares.revokedAt), isNull(fieldInquiryPeerShares.reviewedAt)));
  }
  const rows = await db.select().from(fieldInquiryDecisions).where(and(eq(fieldInquiryDecisions.userId, input.userId), eq(fieldInquiryDecisions.moduleId, input.moduleId))).limit(1);
  return rows[0] ? toStoredFieldInquiryDecision(rows[0]) : null;
}
async function getFieldInquiryDecisionForOwner(userId, moduleId) {
  const db = await requireDb();
  const rows = await db.select().from(fieldInquiryDecisions).where(and(eq(fieldInquiryDecisions.userId, userId), eq(fieldInquiryDecisions.moduleId, moduleId))).limit(1);
  return rows[0] ? toStoredFieldInquiryDecision(rows[0]) : null;
}
async function listFieldInquiryPeerSharesForOwner(ownerUserId, decisionId) {
  const db = await requireDb();
  const decisionRows = await db.select().from(fieldInquiryDecisions).where(and(eq(fieldInquiryDecisions.id, decisionId), eq(fieldInquiryDecisions.userId, ownerUserId))).limit(1);
  if (!decisionRows[0]) return null;
  const shares = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.ownerUserId, ownerUserId), eq(fieldInquiryPeerShares.decisionId, decisionId))).orderBy(desc(fieldInquiryPeerShares.createdAt));
  return shares.map(toStoredFieldInquiryPeerShare);
}
async function createFieldInquiryPeerShare(input) {
  const db = await requireDb();
  const decisionRows = await db.select().from(fieldInquiryDecisions).where(and(eq(fieldInquiryDecisions.id, input.decisionId), eq(fieldInquiryDecisions.userId, input.ownerUserId))).limit(1);
  if (!decisionRows[0]) return null;
  const activeShares = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.ownerUserId, input.ownerUserId), eq(fieldInquiryPeerShares.decisionId, input.decisionId), isNull(fieldInquiryPeerShares.revokedAt))).limit(1);
  if (activeShares[0]) return null;
  const shareToken = crypto.randomUUID().replace(/-/g, "");
  const result = await db.insert(fieldInquiryPeerShares).values({ decisionId: input.decisionId, ownerUserId: input.ownerUserId, shareToken, pairLabel: input.pairLabel?.trim() || null });
  const shares = await db.select().from(fieldInquiryPeerShares).where(eq(fieldInquiryPeerShares.id, Number(result[0].insertId))).limit(1);
  return shares[0] ? toStoredFieldInquiryPeerShare(shares[0]) : null;
}
async function revokeFieldInquiryPeerShare(ownerUserId, id) {
  const db = await requireDb();
  const result = await db.update(fieldInquiryPeerShares).set({ revokedAt: /* @__PURE__ */ new Date() }).where(and(eq(fieldInquiryPeerShares.id, id), eq(fieldInquiryPeerShares.ownerUserId, ownerUserId), isNull(fieldInquiryPeerShares.revokedAt)));
  return result[0].affectedRows > 0;
}
async function getActiveFieldInquiryPeerShare(shareToken) {
  const db = await requireDb();
  const shareRows = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.shareToken, shareToken), isNull(fieldInquiryPeerShares.revokedAt))).limit(1);
  const share = shareRows[0];
  if (!share) return null;
  const decisionRows = await db.select().from(fieldInquiryDecisions).where(eq(fieldInquiryDecisions.id, share.decisionId)).limit(1);
  const decision = decisionRows[0];
  return decision ? { share: toStoredFieldInquiryPeerShare(share), decision: toStoredFieldInquiryDecision(decision) } : null;
}
async function submitFieldInquiryPeerReview(input) {
  const db = await requireDb();
  const shareRows = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.shareToken, input.shareToken), isNull(fieldInquiryPeerShares.revokedAt))).limit(1);
  const share = shareRows[0];
  if (!share || share.ownerUserId === input.reviewerUserId) return false;
  const result = await db.update(fieldInquiryPeerShares).set({ reviewerUserId: input.reviewerUserId, reviewerName: input.reviewerName, feedbackJson: JSON.stringify(input.feedback), reviewedAt: /* @__PURE__ */ new Date() }).where(and(eq(fieldInquiryPeerShares.id, share.id), isNull(fieldInquiryPeerShares.revokedAt), isNull(fieldInquiryPeerShares.reviewedAt)));
  return result[0].affectedRows > 0;
}
async function getFieldInquiryPeerReflectionForOwner(input) {
  const db = await requireDb();
  const shares = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.id, input.shareId), eq(fieldInquiryPeerShares.ownerUserId, input.ownerUserId), isNotNull(fieldInquiryPeerShares.reviewedAt))).limit(1);
  if (!shares[0]) return null;
  const reflections = await db.select().from(fieldInquiryPeerReflections).where(and(eq(fieldInquiryPeerReflections.shareId, input.shareId), eq(fieldInquiryPeerReflections.userId, input.ownerUserId))).limit(1);
  return reflections[0] ? toStoredFieldInquiryPeerReflection(reflections[0]) : null;
}
async function saveFieldInquiryPeerReflectionForOwner(input) {
  const db = await requireDb();
  const shares = await db.select().from(fieldInquiryPeerShares).where(and(eq(fieldInquiryPeerShares.id, input.shareId), eq(fieldInquiryPeerShares.ownerUserId, input.ownerUserId), isNotNull(fieldInquiryPeerShares.reviewedAt))).limit(1);
  if (!shares[0]) return null;
  await db.insert(fieldInquiryPeerReflections).values({ userId: input.ownerUserId, shareId: input.shareId, payloadJson: JSON.stringify(input.payload) }).onDuplicateKeyUpdate({ set: { payloadJson: JSON.stringify(input.payload), updatedAt: /* @__PURE__ */ new Date() } });
  const reflections = await db.select().from(fieldInquiryPeerReflections).where(and(eq(fieldInquiryPeerReflections.shareId, input.shareId), eq(fieldInquiryPeerReflections.userId, input.ownerUserId))).limit(1);
  return reflections[0] ? toStoredFieldInquiryPeerReflection(reflections[0]) : null;
}
function toStoredCropDiagnosisAnnotationReview(entry) {
  return { ...entry, payload: JSON.parse(entry.payloadJson) };
}
async function createCropDiagnosisAnnotationReviewSubmission(input) {
  const db = await requireDb();
  const result = await db.insert(cropDiagnosisAnnotationReviews).values({ userId: input.userId, payloadJson: JSON.stringify(input.payload) });
  const rows = await db.select().from(cropDiagnosisAnnotationReviews).where(eq(cropDiagnosisAnnotationReviews.id, Number(result[0].insertId))).limit(1);
  return rows[0] ? toStoredCropDiagnosisAnnotationReview(rows[0]) : null;
}
async function listMyCropDiagnosisAnnotationReviews(userId) {
  const db = await requireDb();
  const entries = await db.select().from(cropDiagnosisAnnotationReviews).where(eq(cropDiagnosisAnnotationReviews.userId, userId)).orderBy(desc(cropDiagnosisAnnotationReviews.submittedAt));
  return entries.map(toStoredCropDiagnosisAnnotationReview);
}
async function listCropDiagnosisAnnotationNotificationStates(userId) {
  const db = await requireDb();
  return db.select({
    id: cropDiagnosisAnnotationReviews.id,
    status: cropDiagnosisAnnotationReviews.status,
    supervisorName: cropDiagnosisAnnotationReviews.supervisorName,
    feedback: cropDiagnosisAnnotationReviews.feedback,
    feedbackReadAt: cropDiagnosisAnnotationReviews.feedbackReadAt,
    submittedAt: cropDiagnosisAnnotationReviews.submittedAt,
    reviewedAt: cropDiagnosisAnnotationReviews.reviewedAt
  }).from(cropDiagnosisAnnotationReviews).where(eq(cropDiagnosisAnnotationReviews.userId, userId)).orderBy(desc(sql`COALESCE(${cropDiagnosisAnnotationReviews.reviewedAt}, ${cropDiagnosisAnnotationReviews.submittedAt})`));
}
function buildCropDiagnosisAnnotationFeedbackReadFilter(userId, ids) {
  const conditions = [
    eq(cropDiagnosisAnnotationReviews.userId, userId),
    isNotNull(cropDiagnosisAnnotationReviews.feedback),
    isNull(cropDiagnosisAnnotationReviews.feedbackReadAt)
  ];
  if (ids?.length) conditions.push(inArray(cropDiagnosisAnnotationReviews.id, ids));
  return and(...conditions);
}
async function markCropDiagnosisAnnotationFeedbackRead(userId, ids) {
  const db = await requireDb();
  const result = await db.update(cropDiagnosisAnnotationReviews).set({ feedbackReadAt: /* @__PURE__ */ new Date(), updatedAt: /* @__PURE__ */ new Date() }).where(buildCropDiagnosisAnnotationFeedbackReadFilter(userId, ids));
  return result[0].affectedRows;
}
async function listCropDiagnosisAnnotationReviewsForSupervisor() {
  const db = await requireDb();
  const rows = await db.select({ review: cropDiagnosisAnnotationReviews, learnerName: users.name, learnerEmail: users.email }).from(cropDiagnosisAnnotationReviews).innerJoin(users, eq(cropDiagnosisAnnotationReviews.userId, users.id)).orderBy(desc(cropDiagnosisAnnotationReviews.submittedAt));
  return rows.map((row) => ({ ...toStoredCropDiagnosisAnnotationReview(row.review), learnerName: row.learnerName, learnerEmail: row.learnerEmail }));
}
async function submitCropDiagnosisAnnotationSupervisorFeedback(input) {
  const db = await requireDb();
  const result = await db.update(cropDiagnosisAnnotationReviews).set({ status: input.status, supervisorUserId: input.supervisorUserId, supervisorName: input.supervisorName, feedback: input.feedback, feedbackReadAt: null, reviewedAt: /* @__PURE__ */ new Date(), updatedAt: /* @__PURE__ */ new Date() }).where(eq(cropDiagnosisAnnotationReviews.id, input.id));
  return result[0].affectedRows > 0;
}
function toStoredCompetencyAssessment(entry) {
  const payload = JSON.parse(entry.payloadJson);
  return {
    ...entry,
    payload: { evidenceSummary: payload.evidenceSummary ?? "", taskContext: payload.taskContext ?? "", reviewOrReferral: payload.reviewOrReferral ?? "", attachments: payload.attachments ?? [] },
    scorecard: entry.scorecardJson ? JSON.parse(entry.scorecardJson) : null
  };
}
async function createCompetencyAssessmentSubmission(input) {
  const db = await requireDb();
  if (input.revisionOfAssessmentId) {
    const originals = await db.select({ id: competencyAssessments.id }).from(competencyAssessments).where(and(eq(competencyAssessments.id, input.revisionOfAssessmentId), eq(competencyAssessments.userId, input.userId), eq(competencyAssessments.moduleId, input.moduleId), eq(competencyAssessments.status, "revision_requested"))).limit(1);
    if (!originals[0]) return null;
    const existing = await db.select({ id: competencyAssessments.id }).from(competencyAssessments).where(and(eq(competencyAssessments.userId, input.userId), eq(competencyAssessments.revisionOfAssessmentId, input.revisionOfAssessmentId))).limit(1);
    if (existing[0]) return null;
  }
  const result = await db.insert(competencyAssessments).values({ userId: input.userId, moduleId: input.moduleId, revisionOfAssessmentId: input.revisionOfAssessmentId, payloadJson: JSON.stringify(input.payload) });
  const rows = await db.select().from(competencyAssessments).where(eq(competencyAssessments.id, Number(result[0].insertId))).limit(1);
  return rows[0] ? toStoredCompetencyAssessment(rows[0]) : null;
}
async function getCompetencyEvidenceComparisonForLearner(userId, assessmentId) {
  const db = await requireDb();
  const requested = await db.select().from(competencyAssessments).where(and(eq(competencyAssessments.id, assessmentId), eq(competencyAssessments.userId, userId))).limit(1);
  const candidate = requested[0];
  if (!candidate) return null;
  const originalId = candidate.revisionOfAssessmentId ?? candidate.id;
  const originalRows = await db.select().from(competencyAssessments).where(and(eq(competencyAssessments.id, originalId), eq(competencyAssessments.userId, userId), eq(competencyAssessments.status, "revision_requested"))).limit(1);
  const original = originalRows[0];
  if (!original) return null;
  const revisedRows = await db.select().from(competencyAssessments).where(and(eq(competencyAssessments.userId, userId), eq(competencyAssessments.revisionOfAssessmentId, original.id))).limit(1);
  const reflectionRows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, userId), eq(learnerReflections.focus, scorecardReflectionFocus(original.id)))).limit(1);
  return { original: toStoredCompetencyAssessment(original), revised: revisedRows[0] ? toStoredCompetencyAssessment(revisedRows[0]) : null, reflection: parseScorecardReflection(reflectionRows[0]?.reflection) };
}
async function getCompetencyEvidenceComparisonForSupervisor(assessmentId) {
  const db = await requireDb();
  const requested = await db.select().from(competencyAssessments).where(eq(competencyAssessments.id, assessmentId)).limit(1);
  const candidate = requested[0];
  if (!candidate) return null;
  const originalId = candidate.revisionOfAssessmentId ?? candidate.id;
  const originalRows = await db.select().from(competencyAssessments).where(and(eq(competencyAssessments.id, originalId), eq(competencyAssessments.status, "revision_requested"))).limit(1);
  const original = originalRows[0];
  if (!original) return null;
  const revisedRows = await db.select().from(competencyAssessments).where(eq(competencyAssessments.revisionOfAssessmentId, original.id)).limit(1);
  const reflectionRows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, original.userId), eq(learnerReflections.focus, scorecardReflectionFocus(original.id)))).limit(1);
  return { original: toStoredCompetencyAssessment(original), revised: revisedRows[0] ? toStoredCompetencyAssessment(revisedRows[0]) : null, reflection: parseScorecardReflection(reflectionRows[0]?.reflection) };
}
async function listMyCompetencyAssessments(userId) {
  const db = await requireDb();
  const entries = await db.select().from(competencyAssessments).where(eq(competencyAssessments.userId, userId)).orderBy(desc(competencyAssessments.submittedAt));
  return entries.map(toStoredCompetencyAssessment);
}
async function listCompetencyAssessmentsForSupervisor() {
  const db = await requireDb();
  const rows = await db.select({ assessment: competencyAssessments, learnerName: users.name, learnerEmail: users.email }).from(competencyAssessments).innerJoin(users, eq(competencyAssessments.userId, users.id)).orderBy(desc(competencyAssessments.submittedAt));
  return rows.map((row) => ({ ...toStoredCompetencyAssessment(row.assessment), learnerName: row.learnerName, learnerEmail: row.learnerEmail }));
}
async function submitSupervisorCompetencyScore(input) {
  const db = await requireDb();
  const result = await db.update(competencyAssessments).set({ status: input.status, scorecardJson: JSON.stringify(input.scorecard), supervisorUserId: input.supervisorUserId, supervisorName: input.supervisorName, feedback: input.feedback, feedbackReadAt: null, reviewedAt: /* @__PURE__ */ new Date(), updatedAt: /* @__PURE__ */ new Date() }).where(eq(competencyAssessments.id, input.id));
  return result[0].affectedRows > 0;
}
async function listCompetencyAssessmentNotificationStates(userId) {
  const db = await requireDb();
  return db.select({
    id: competencyAssessments.id,
    moduleId: competencyAssessments.moduleId,
    status: competencyAssessments.status,
    supervisorName: competencyAssessments.supervisorName,
    feedback: competencyAssessments.feedback,
    feedbackReadAt: competencyAssessments.feedbackReadAt,
    submittedAt: competencyAssessments.submittedAt,
    reviewedAt: competencyAssessments.reviewedAt
  }).from(competencyAssessments).where(eq(competencyAssessments.userId, userId)).orderBy(desc(sql`COALESCE(${competencyAssessments.reviewedAt}, ${competencyAssessments.submittedAt})`));
}
function buildCompetencyAssessmentFeedbackReadFilter(userId, ids) {
  const conditions = [
    eq(competencyAssessments.userId, userId),
    isNotNull(competencyAssessments.feedback),
    isNull(competencyAssessments.feedbackReadAt)
  ];
  if (ids?.length) conditions.push(inArray(competencyAssessments.id, ids));
  return and(...conditions);
}
async function markCompetencyAssessmentFeedbackRead(userId, ids) {
  const db = await requireDb();
  const result = await db.update(competencyAssessments).set({ feedbackReadAt: /* @__PURE__ */ new Date(), updatedAt: /* @__PURE__ */ new Date() }).where(buildCompetencyAssessmentFeedbackReadFilter(userId, ids));
  return result[0].affectedRows;
}
async function getScorecardReflectionForLearner(userId, assessmentId) {
  const db = await requireDb();
  const assessmentRows = await db.select().from(competencyAssessments).where(and(eq(competencyAssessments.id, assessmentId), eq(competencyAssessments.userId, userId))).limit(1);
  const assessment = assessmentRows[0];
  if (!assessment) return null;
  const reflectionRows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, userId), eq(learnerReflections.focus, scorecardReflectionFocus(assessmentId)))).limit(1);
  return { assessment: toStoredCompetencyAssessment(assessment), reflection: parseScorecardReflection(reflectionRows[0]?.reflection) };
}
async function saveScorecardReflectionForLearner(input) {
  const db = await requireDb();
  const assessmentRows = await db.select({ id: competencyAssessments.id, scorecardJson: competencyAssessments.scorecardJson, feedback: competencyAssessments.feedback }).from(competencyAssessments).where(and(eq(competencyAssessments.id, input.assessmentId), eq(competencyAssessments.userId, input.userId))).limit(1);
  const assessment = assessmentRows[0];
  if (!assessment || !assessment.scorecardJson || !assessment.feedback) return null;
  const focus = scorecardReflectionFocus(input.assessmentId);
  await db.insert(learnerReflections).values({ userId: input.userId, focus, reflection: JSON.stringify(input.reflection) }).onDuplicateKeyUpdate({ set: { reflection: JSON.stringify(input.reflection), updatedAt: /* @__PURE__ */ new Date() } });
  const rows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, input.userId), eq(learnerReflections.focus, focus))).limit(1);
  return rows[0] ? parseScorecardReflection(rows[0].reflection) : null;
}
async function getScorecardReflectionForSupervisor(assessmentId) {
  const db = await requireDb();
  const assessmentRows = await db.select({ userId: competencyAssessments.userId }).from(competencyAssessments).where(eq(competencyAssessments.id, assessmentId)).limit(1);
  const assessment = assessmentRows[0];
  if (!assessment) return null;
  const rows = await db.select().from(learnerReflections).where(and(eq(learnerReflections.userId, assessment.userId), eq(learnerReflections.focus, scorecardReflectionFocus(assessmentId)))).limit(1);
  return rows[0] ? parseScorecardReflection(rows[0].reflection) : null;
}
function toStoredFieldPracticum(entry) {
  return { ...entry, payload: JSON.parse(entry.payloadJson) };
}
async function listFieldPracticumEntries(userId) {
  const db = await requireDb();
  const entries = await db.select().from(fieldPracticumEntries).where(eq(fieldPracticumEntries.userId, userId)).orderBy(desc(fieldPracticumEntries.updatedAt));
  return entries.map(toStoredFieldPracticum);
}
async function getFieldPracticumEntry(userId, id) {
  const db = await requireDb();
  const entries = await db.select().from(fieldPracticumEntries).where(and(eq(fieldPracticumEntries.id, id), eq(fieldPracticumEntries.userId, userId))).limit(1);
  return entries[0] ? toStoredFieldPracticum(entries[0]) : null;
}
async function saveFieldPracticumEntry(input) {
  const db = await requireDb();
  const values = { title: input.title, payloadJson: JSON.stringify(input.payload), updatedAt: /* @__PURE__ */ new Date() };
  if (input.id) {
    const result2 = await db.update(fieldPracticumEntries).set(values).where(and(eq(fieldPracticumEntries.id, input.id), eq(fieldPracticumEntries.userId, input.userId)));
    if (result2[0].affectedRows === 0) return null;
    return getFieldPracticumEntry(input.userId, input.id);
  }
  const result = await db.insert(fieldPracticumEntries).values({ userId: input.userId, ...values });
  return getFieldPracticumEntry(input.userId, Number(result[0].insertId));
}
async function deleteFieldPracticumEntry(userId, id) {
  const db = await requireDb();
  const result = await db.delete(fieldPracticumEntries).where(and(eq(fieldPracticumEntries.id, id), eq(fieldPracticumEntries.userId, userId)));
  return result[0].affectedRows > 0;
}
function toStoredCapstoneSubmission(submission) {
  return { ...submission, payload: JSON.parse(submission.payloadJson) };
}
async function listCapstoneSubmissions(userId) {
  const db = await requireDb();
  const submissions = await db.select().from(capstoneSubmissions).where(eq(capstoneSubmissions.userId, userId)).orderBy(desc(capstoneSubmissions.updatedAt));
  return submissions.map(toStoredCapstoneSubmission);
}
async function saveCapstoneSubmission(input) {
  const db = await requireDb();
  await db.insert(capstoneSubmissions).values({ userId: input.userId, capstoneId: input.capstoneId, payloadJson: JSON.stringify(input.payload) }).onDuplicateKeyUpdate({ set: { payloadJson: JSON.stringify(input.payload), updatedAt: /* @__PURE__ */ new Date() } });
  const rows = await db.select().from(capstoneSubmissions).where(and(eq(capstoneSubmissions.userId, input.userId), eq(capstoneSubmissions.capstoneId, input.capstoneId))).limit(1);
  return toStoredCapstoneSubmission(rows[0]);
}

// server/_core/cookies.ts
function isSecureRequest(req) {
  if (req.protocol === "https") return true;
  const forwardedProto = req.headers["x-forwarded-proto"];
  if (!forwardedProto) return false;
  const protoList = Array.isArray(forwardedProto) ? forwardedProto : forwardedProto.split(",");
  return protoList.some((proto) => proto.trim().toLowerCase() === "https");
}
function getSessionCookieOptions(req) {
  return {
    httpOnly: true,
    path: "/",
    sameSite: "none",
    secure: isSecureRequest(req)
  };
}

// shared/_core/errors.ts
var HttpError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.name = "HttpError";
  }
};
var ForbiddenError = (msg) => new HttpError(403, msg);

// server/_core/sdk.ts
import axios from "axios";
import { parse as parseCookieHeader } from "cookie";
import { SignJWT, jwtVerify } from "jose";
var isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
var EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
var GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
var GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;
var OAuthService = class {
  constructor(client) {
    this.client = client;
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: OAUTH_SERVER_URL is not configured! Set OAUTH_SERVER_URL environment variable."
      );
    }
  }
  decodeState(state) {
    return decodeOAuthState(state).redirectUri;
  }
  async getTokenByCode(code, state) {
    const payload = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state)
    };
    const { data } = await this.client.post(
      EXCHANGE_TOKEN_PATH,
      payload
    );
    return data;
  }
  async getUserInfoByToken(token) {
    const { data } = await this.client.post(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken
      }
    );
    return data;
  }
};
var createOAuthHttpClient = () => axios.create({
  baseURL: ENV.oAuthServerUrl,
  timeout: AXIOS_TIMEOUT_MS
});
var SDKServer = class {
  client;
  oauthService;
  constructor(client = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }
  deriveLoginMethod(platforms, fallback) {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set(
      platforms.filter((p) => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (set.has("REGISTERED_PLATFORM_MICROSOFT") || set.has("REGISTERED_PLATFORM_AZURE"))
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }
  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(code, state) {
    return this.oauthService.getTokenByCode(code, state);
  }
  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken) {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken
    });
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  parseCookies(cookieHeader) {
    if (!cookieHeader) {
      return /* @__PURE__ */ new Map();
    }
    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }
  getSessionSecret() {
    const secret = ENV.cookieSecret;
    return new TextEncoder().encode(secret);
  }
  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(openId, options = {}) {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || ""
      },
      options
    );
  }
  async signSession(payload, options = {}) {
    const issuedAt = Date.now();
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1e3);
    const secretKey = this.getSessionSecret();
    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name
    }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setExpirationTime(expirationSeconds).sign(secretKey);
  }
  async verifySession(cookieValue) {
    if (!cookieValue) {
      console.warn("[Auth] Missing session cookie");
      return null;
    }
    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"]
      });
      const { openId, appId, name } = payload;
      if (!isNonEmptyString(openId) || !isNonEmptyString(appId) || !isNonEmptyString(name)) {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }
      return {
        openId,
        appId,
        name
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }
  async getUserInfoWithJwt(jwtToken) {
    const payload = {
      jwtToken,
      projectId: ENV.appId
    };
    const { data } = await this.client.post(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  async authenticateRequest(req) {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }
    const session = await this.verifySession(sessionToken);
    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }
    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }
    const sessionUserId = session.openId;
    const signedInAt = /* @__PURE__ */ new Date();
    let user = await getUserByOpenId(sessionUserId);
    if (!user) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
        await upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt
        });
        user = await getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }
    if (!user) {
      throw ForbiddenError("User not found");
    }
    await upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt
    });
    return user;
  }
};
var CRON_OPEN_ID_PREFIX = "cron_";
function buildCronUser(userInfo) {
  const now = /* @__PURE__ */ new Date();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? void 0,
    isCron: true
  };
}
var sdk = new SDKServer();

// server/_core/oauth.ts
function getQueryParam(req, key) {
  const value = req.query[key];
  return typeof value === "string" ? value : void 0;
}
function registerOAuthRoutes(app) {
  app.get("/api/oauth/callback", async (req, res) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }
    const { nonce } = decodeOAuthState(state);
    const expectedNonce = parseCookieHeader2(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
    if (!nonce || nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure: true, sameSite: "none" });
    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }
      await upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: /* @__PURE__ */ new Date()
      });
      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
      res.redirect(302, "/");
    } catch (error) {
      console.error("[OAuth] Callback failed", error);
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}

// server/_core/storageProxy.ts
function registerStorageProxy(app) {
  app.get("/manus-storage/*", async (req, res) => {
    const key = req.params[0];
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }
    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(500).send("Storage proxy not configured");
      return;
    }
    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/"
      );
      forgeUrl.searchParams.set("path", key);
      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` }
      });
      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }
      const { url } = await forgeResp.json();
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }
      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });
}

// server/routers.ts
import { TRPCError as TRPCError3 } from "@trpc/server";
import { z as z2 } from "zod";

// shared/curriculum.ts
var cropAdvisorCourse = {
  id: "crop-advisor-foundations",
  title: "Crop Advisor Foundations",
  subtitle: "A field-centred pathway from observation to defensible recommendations.",
  duration: "Approx. 16 hours",
  credentialName: "Crop Advisor Foundations Certificate",
  passMark: 80,
  modules: [
    {
      id: "advisory-practice",
      index: 1,
      title: "Advisory practice",
      eyebrow: "Module 01",
      description: "Build a grower-centred, repeatable advisory process that turns field questions into transparent, reviewable decisions without overclaiming certainty.",
      lessons: [
        {
          id: "observe-frame-decide",
          title: "Observe, frame, decide",
          duration: "28 min",
          kicker: "The advisory sequence",
          summary: "Translate a grower concern into a defined field decision, a purposeful comparison, and a bounded next step that fits the farm\u2019s operating context.",
          outcomes: [
            "Elicit the grower\u2019s purpose, concern, constraints, and decision that the visit must support.",
            "Separate direct observation, grower report, inference, and uncertainty in a field evidence ledger.",
            "Use a field question and meaningful comparison to define the evidence required before acting.",
            "Set a bounded next action and record the conditions that can change its suitability."
          ],
          sections: [
            {
              heading: "Start with the grower\u2019s decision, not a ready-made solution",
              body: "A useful crop-advisor visit begins with the decision the grower is trying to make, not with a product, diagnosis, or technique already assumed. Ask what outcome matters, what has changed, what action is being considered, and what practical limits shape that choice. Then state the crop, growth stage, field location, visible concern or opportunity, and decision at stake. This creates a boundary around the evidence needed and prevents a striking symptom, an advisor preference, or a familiar input from becoming the entire diagnosis.",
              callout: "Field discipline: record the grower\u2019s question, what is seen, where it occurs, and how it varies before explaining why it happened."
            },
            {
              heading: "Build evidence across the field, not around one plant",
              body: "Compare affected and unaffected areas at a similar crop stage. Review distribution, extent, crop condition, recent weather, irrigation or drainage patterns, planting date, cultivar, prior crop, fertility history, and recent management changes. Look for a counter-example that could challenge the first explanation: a healthy plant in a similar setting, a weak plant in a different zone, or a change that does not fit the apparent pattern. A recommendation is stronger when it accounts for field variation rather than only the most striking plant."
            },
            {
              heading: "Sort the evidence before interpreting it",
              body: "Use four clear labels in your notes: observed, reported, inferred, and still unknown. An observation is something you directly saw or measured; a report is useful context supplied by the grower or another source; an inference is a provisional explanation; and an unknown is a gap that could change the decision. This simple ledger makes reasoning reviewable, protects the grower from false certainty, and helps a colleague or specialist see exactly what has and has not been established.",
              callout: "A pattern can justify a question. It does not, by itself, confirm a cause, a treatment, or a universal recommendation."
            },
            {
              heading: "Make the next step auditable and bounded",
              body: "Document the proposed next step, its purpose, the evidence supporting it, practical constraints, and the observation that will be monitored afterward. Where uncertainty remains, identify the next low-risk observation, current authorised source, diagnostic route, or specialist support that could reduce it. The record supports continuity between visits and gives the grower a clear basis for deciding whether to proceed, pause, or seek further advice."
            }
          ]
        },
        {
          id: "stewardship-records",
          title: "Stewardship, records, and risk",
          duration: "24 min",
          kicker: "Professional responsibility",
          summary: "Use transparent records, consent-aware documentation, and risk-aware communication to keep advice technically sound, proportionate, and professionally defensible.",
          outcomes: [
            "Create a traceable field-visit record that distinguishes decision evidence from assumptions.",
            "Agree how observations, images, samples, and follow-up information can be recorded and shared.",
            "Communicate uncertainty, conditions, and alternatives without making advice vague.",
            "Recognise when a recommendation should be deferred, escalated, or referred."
          ],
          sections: [
            {
              heading: "Keep the advisory record complete, proportionate, and permission-aware",
              body: "A useful record includes the date, field identity, crop and growth stage, grower objective, observations, reported history, samples or diagnostics considered, bounded next step, conditions, and planned follow-up. Ask permission before capturing photographs or sharing identifiable field information, and record only what is needed for the agreed advisory purpose. Avoid replacing field evidence with memory after the visit. Notes that distinguish facts from assumptions are especially valuable when several people support the same grower or field."
            },
            {
              heading: "Treat risk and implementation capacity as part of the decision",
              body: "Every potential action has a practical context: weather, soil condition, crop stress, labour, access, equipment capability, neighbouring sensitive areas, current authorised requirements, and worker safety. Discuss which conditions the grower can realistically meet and which condition would cause the next step to change. A technically plausible option that cannot be carried out safely, lawfully, or consistently is not yet a useful recommendation. This is more honest and more practical than presenting advice as universally applicable.",
              callout: "Professional judgement includes knowing when more evidence, local expertise, a current authorised source, or specialist referral is needed before action."
            },
            {
              heading: "Close the loop with a shared review plan",
              body: "Agree the outcome indicator, field location, and review timing that will test whether the next step is helping. Capture the result, including unexpected effects and conditions that changed. If a sample, diagnostic service, or specialist is needed, explain the purpose of the referral, information being shared, and the next contact point. Over time, these records build local knowledge about field zones, timing, and management responses without confusing correlation for certainty."
            }
          ]
        },
        {
          id: "consult-handover-and-refer",
          title: "Consult, hand over, and refer",
          duration: "22 min",
          kicker: "Advisory relationship in practice",
          summary: "Turn a field visit into a shared, practical next-step plan that respects grower knowledge, makes conditions visible, and uses referral when the decision exceeds the evidence or role.",
          outcomes: [
            "Use open questions and reflective summaries to check that the grower\u2019s concern and constraints have been understood.",
            "Co-design a short handover that names the next step, its purpose, conditions, and review indicator.",
            "Prepare a concise, factual referral brief when specialist or laboratory support is needed."
          ],
          sections: [
            {
              heading: "Listen for the operating context",
              body: "Start the conversation with the grower\u2019s account of the field, what has already been tried, and the outcome they need to protect. Use open questions, then reflect back the key facts and constraints in plain language: \u201CI understand the decision is \u2026, the evidence so far is \u2026, and the practical limits are \u2026.\u201D This checks understanding before technical language enters the discussion and recognises that local field history is evidence that must be tested, not ignored.",
              callout: "The advisor\u2019s role is not to replace grower judgement. It is to make the decision process clearer, safer, and more reviewable."
            },
            {
              heading: "Hand over a decision note the grower can use",
              body: "Before leaving, summarise five points: the field question, evidence observed, what remains uncertain, the agreed next step, and the specific condition for review or pause. Use language the grower can repeat to other farm workers or advisors. Where there are alternatives, name the trade-off rather than pretending one option is automatically right. A concise handover turns an advisory conversation into an accountable plan rather than an instruction that loses its context."
            },
            {
              heading: "Refer with a useful factual brief",
              body: "Refer when the evidence is insufficient for the consequence of the decision, the issue requires specialist capability, or the advisor lacks authority to provide the necessary guidance. A useful referral brief states the field question, crop and stage, location or mapped pattern, observations and comparison evidence, reported history, photographs or samples only where authorised, what has already been checked, and the decision that needs support. Do not fill gaps with a confident claim; make the uncertainty visible so the next professional can investigate efficiently.",
              callout: "Source-informed practice: strong field visits prepare purposefully, ask and observe before answering, keep a visit record, and follow up; advisory services are most useful when responsive to local needs and context."
            }
          ]
        }
      ],
      assessment: {
        id: "advisory-practice-check",
        title: "Advisory practice check",
        description: "Demonstrate a disciplined sequence from field observation to a defensible next action.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "ap-1",
            prompt: "A grower reports uneven yellowing across a maize field. What is the strongest first action?",
            options: [
              { id: "a", label: "Recommend a corrective nutrient application immediately." },
              { id: "b", label: "Compare affected and unaffected zones and document the field pattern." },
              { id: "c", label: "Assume the cultivar is unsuitable for the field." },
              { id: "d", label: "Wait until harvest to decide whether the issue matters." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Comparing zones helps distinguish a field pattern from a single symptom and directs the next diagnostic step.",
              incorrect: "Begin by observing and documenting the pattern across affected and unaffected areas; an intervention should follow evidence."
            }
          },
          {
            id: "ap-2",
            prompt: "Which record makes a recommendation most traceable for a later follow-up visit?",
            options: [
              { id: "a", label: "Only the product name and application rate." },
              { id: "b", label: "A brief note that the crop looked stressed." },
              { id: "c", label: "Field observations, evidence used, recommendation, constraints, and follow-up plan." },
              { id: "d", label: "The grower\u2019s expected yield target only." }
            ],
            correctOptionId: "c",
            feedback: {
              correct: "Correct. Traceability depends on connecting the evidence, decision, constraints, and intended review.",
              incorrect: "A professional record connects the observations and evidence to the recommendation, constraints, and planned follow-up."
            }
          },
          {
            id: "ap-3",
            prompt: "When should an advisor defer a recommendation or seek additional expertise?",
            options: [
              { id: "a", label: "Whenever a grower asks for a written record." },
              { id: "b", label: "When the evidence is insufficient for the risk or the issue exceeds the advisor\u2019s competence." },
              { id: "c", label: "Only after an intervention fails." },
              { id: "d", label: "Never; decisive answers are always more useful." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Escalation is a professional control when evidence or competence is not sufficient for the decision\u2019s consequence.",
              incorrect: "Advice should be deferred or escalated when the evidence is inadequate for the risk or specialised competence is required."
            }
          },
          {
            id: "ap-4",
            prompt: "What makes a follow-up plan useful for testing whether an advisory recommendation worked?",
            options: [
              { id: "a", label: "A promise to revisit at harvest, without defining what will be checked." },
              { id: "b", label: "A named outcome indicator, field location, review timing, and condition that would require the advice to change." },
              { id: "c", label: "The grower\u2019s original yield target without any field observations." },
              { id: "d", label: "A product name recorded after the visit has ended." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. A defensible follow-up specifies what will be observed, where and when it will be checked, and what evidence would trigger a revised decision.",
              incorrect: "A follow-up must make the recommendation testable by defining the observation, location, timing, and condition that would require the plan to be reviewed."
            }
          }
        ]
      }
    },
    {
      id: "soil-and-nutrition",
      index: 2,
      title: "Soil and nutrition",
      eyebrow: "Module 02",
      description: "Read the root zone as a living water\u2013air\u2013soil system, design representative samples, and turn laboratory results into cautious nutrient-management decisions.",
      lessons: [
        {
          id: "soil-profile-context",
          title: "Read the soil profile in context",
          duration: "30 min",
          kicker: "Soil as a system",
          summary: "Interpret rooting environment, pore space, water movement, structure, and field variability before attaching a nutrient explanation to crop symptoms.",
          outcomes: [
            "Describe the root zone as a changing balance of soil solids, water, air, roots, and biological activity.",
            "Observe profile layers, roots, structure, pore continuity, and moisture distribution without converting a clue into a confirmed cause.",
            "Compare root-zone evidence from contrasting crop areas before inferring a nutrient or management limitation.",
            "Relate soil variability to a practical scouting, sampling, or referral plan."
          ],
          sections: [
            {
              heading: "Read the root zone as a functioning system",
              body: "The root zone is not simply \u201Csoil beneath the crop.\u201D It is a changing balance of solids, pore space, water, air, roots, and biological activity. Those conditions influence whether roots can explore the profile, exchange gases, take up water, and access nutrients. Above-ground symptoms may therefore be shaped by root restriction, saturated or dry pore space, compaction, shallow topsoil, or abrupt texture changes. A spade or soil probe can reveal root distribution, aggregate condition, pore continuity, moisture distribution, and the transition between horizons. Observe several representative positions rather than relying on one excavation.",
              callout: "A laboratory result is easier to interpret when it is paired with a field description of roots, pore space, water condition, and the crop pattern it represents."
            },
            {
              heading: "Trace evidence from the surface into the profile",
              body: "Start with surface clues\u2014cover, crusting, residue, traffic pattern, ponding, slope, and crop distribution\u2014then connect them to the profile. Record where roots become sparse, change direction, or stop; where the soil becomes denser, wetter, drier, or structurally different; and whether the healthy comparison shows the same feature. These are field observations, not automatic diagnoses. Their value is that they help define what a sample, measurement, or specialist review must clarify next."
            },
            {
              heading: "Separate zones before sampling",
              body: "Ridges, depressions, soil types, management history, yield maps, irrigation patterns, and visible crop patterns can define zones with different likely responses. Keep materially different decision zones separate when management may differ. Mark the position, crop stage, and comparison area so later observations can return to the same places. A composite sample is an average; it cannot preserve the difference between zones that should be interpreted separately."
            },
            {
              heading: "Interpret limits before nutrients",
              body: "Nutrient availability and crop uptake depend on water, aeration, rooting, temperature, pH, and biological activity. A nutrient-focused intervention may not correct a yield limitation caused primarily by poor root access or water condition. Sort what is observed, reported, inferred, and still unknown before naming a dominant limitation. Where root-zone evidence and a test result do not agree, retain the uncertainty and identify the next check rather than forcing a single explanation."
            }
          ]
        },
        {
          id: "sampling-to-recommendation",
          title: "From sampling to recommendation",
          duration: "27 min",
          kicker: "Evidence that represents the field",
          summary: "Plan representative samples, protect the evidence chain from field to laboratory, and communicate nutrient decisions with their assumptions and limits.",
          outcomes: [
            "Define the field question and decision zone before selecting sample positions, depth, timing, and laboratory route.",
            "Protect sample identity, cleanliness, and field context through the handover to the laboratory.",
            "Avoid common sources of sampling bias and explain what a composite result can and cannot represent.",
            "State the assumptions, evidence limits, and follow-up checks behind a nutrient-management decision."
          ],
          sections: [
            {
              heading: "Design the sample for the field question",
              body: "State the decision the sample must support, then define the field zone, crop context, soil layer or depth, timing, and laboratory interpretation system that fit that question. Choose sample positions that represent the decision area rather than convenient or visually dramatic spots. Atypical locations\u2014such as headlands, stockpiles, gateways, input bands, or recently disturbed ground\u2014can be valuable as separate investigations but should not silently distort a representative composite sample."
            },
            {
              heading: "Protect the evidence chain",
              body: "Use clean tools and containers, label samples immediately, and keep field identity, crop context, depth, zone, date, and relevant history attached to the sample. Record the route and exclusions used to collect it. The laboratory can only analyse what it receives; poor field representation cannot be repaired by a precise analytical result. Keep the laboratory\u2019s current instructions and interpretation basis with the result so a later advisor can understand what the number does\u2014and does not\u2014mean.",
              callout: "Sampling error or lost context can be a larger practical risk than a small difference between two legitimate laboratory numbers."
            },
            {
              heading: "Explain the decision\u2019s basis and limits",
              body: "When translating a report into advice, state the crop need, expected yield context, nutrient-source assumptions, placement and timing considerations, and root-zone constraints such as water condition, pH, or shallow rooting. Specify what will be monitored afterward, especially where response is uncertain or field variability is high. A soil result is evidence in a wider decision; it is not authority for an unverified product or rate."
            }
          ]
        },
        {
          id: "root-zone-evidence-sequence",
          title: "Build a root-zone evidence sequence",
          duration: "26 min",
          kicker: "From profile to next check",
          summary: "Use a repeatable sequence to compare two field zones, preserve observation quality, and decide whether to recheck, sample, or seek qualified interpretation.",
          outcomes: [
            "Frame a root-zone question that identifies the crop stage, decision, comparison zone, and evidence gap.",
            "Build an evidence note that links surface condition, soil profile, root distribution, moisture, and crop pattern.",
            "Use matched-zone comparison to challenge an initial nutrient explanation.",
            "Choose a bounded next evidence step, follow-up indicator, or qualified referral without prescribing an input."
          ],
          sections: [
            {
              heading: "1. Frame the root-zone question",
              body: "Write the decision in one sentence: \u201CBefore deciding whether a nutrient response is appropriate in this crop zone, what root-zone evidence must be checked?\u201D Add the crop stage, affected area, healthy or typical comparison area, and the practical consequence of being wrong. This frames the work around evidence needed for a decision, rather than around proving a favoured explanation."
            },
            {
              heading: "2. Compare matched field positions",
              body: "Choose an affected or uncertain position and a meaningful comparison at a similar crop stage. For each, record surface cover and condition, crop distribution, root depth and branching where visible, soil structure and pore continuity, moisture condition, layers or abrupt changes, and recent water or management context. Keep observations separate from the grower\u2019s report and from your interpretation. The comparison is useful when it exposes both similarities and differences that the first explanation must account for.",
              callout: "The aim is not to find a single perfect hole. It is to create a fair, repeatable comparison that another advisor could understand and revisit."
            },
            {
              heading: "3. Decide what the evidence can support",
              body: "Review the two notes together. Which observations agree with the leading explanation? Which ones challenge it? What relevant fact is still missing: representative sampling, current laboratory interpretation, a repeat observation after changing conditions, or specialist support? Name the evidence limit plainly. This protects against treating an observed root, wet layer, or laboratory value as proof of a complete diagnosis."
            },
            {
              heading: "4. Set the next evidence and review boundary",
              body: "Choose the lowest-risk next step that reduces the important uncertainty. This may be a properly scoped sample, an additional matched observation, a current authorised interpretation source, or a qualified referral. Record the location, timing, information needed, and the observation that would cause the working explanation to be revised. Do not turn this exercise into a fertiliser selection, dose, or rate decision; those require current local evidence and authorised guidance.",
              callout: "Source-informed practice: healthy soils regulate water, cycle nutrients, and provide physical support for roots; representative sampling begins with zones that match the decision area and retains the field context through interpretation."
            }
          ]
        }
      ],
      assessment: {
        id: "soil-and-nutrition-check",
        title: "Soil and nutrition check",
        description: "Apply soil-profile observations and representative sampling principles to a crop-advisory decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "sn-1",
            prompt: "Why should an advisor inspect roots and soil conditions before concluding that a pale crop is nutrient deficient?",
            options: [
              { id: "a", label: "Because root restriction or water conditions can limit uptake even when nutrients are present." },
              { id: "b", label: "Because laboratory reports are never useful." },
              { id: "c", label: "Because crop colour is unrelated to plant condition." },
              { id: "d", label: "Because nutrient recommendations are only made at harvest." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Crop uptake depends on the rooting environment and water or aeration conditions as well as nutrient supply.",
              incorrect: "Inspect the rooting environment first; root restriction and water conditions can limit uptake despite adequate nutrient supply."
            }
          },
          {
            id: "sn-2",
            prompt: "A field has a low-lying, poorly drained area and a well-drained ridge. What is the best sampling approach if management decisions may differ?",
            options: [
              { id: "a", label: "Mix all cores into one composite sample to save cost." },
              { id: "b", label: "Sample the ridge only because it is easier to access." },
              { id: "c", label: "Create separate representative samples for the distinct management zones." },
              { id: "d", label: "Take one core at the field entrance." }
            ],
            correctOptionId: "c",
            feedback: {
              correct: "Correct. Distinct zones should remain separate when decisions may differ by zone.",
              incorrect: "Keep materially different management zones separate so the sample represents the decision area."
            }
          },
          {
            id: "sn-3",
            prompt: "Which location is usually inappropriate for a representative composite soil sample unless it is the target of the investigation?",
            options: [
              { id: "a", label: "A typical crop row within the sampled zone." },
              { id: "b", label: "A fertiliser band or manure accumulation area." },
              { id: "c", label: "Several evenly distributed points across a uniform zone." },
              { id: "d", label: "A labelled position selected for future comparison." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Localised nutrient sources can bias a composite sample away from the management zone\u2019s typical condition.",
              incorrect: "Avoid localised nutrient sources such as fertiliser bands or manure accumulation areas unless that is the specific investigation."
            }
          },
          {
            id: "sn-4",
            prompt: "A soil report suggests a nutrient shortfall, but the sampled zone was wet and roots were shallow. What is the most defensible next step?",
            options: [
              { id: "a", label: "Apply the highest nutrient rate immediately because the report is precise." },
              { id: "b", label: "Check drainage and root-zone constraints, retain the zone context, and then decide whether nutrient action is likely to help." },
              { id: "c", label: "Ignore soil physical conditions because a laboratory result is always conclusive." },
              { id: "d", label: "Mix the wet-zone result with other zones until one average recommendation is obtained." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. The report needs to be interpreted alongside drainage and rooting conditions because poor aeration or shallow roots can limit response even when a nutrient value is low.",
              incorrect: "Interpret a nutrient result in its root-zone context; verify wetness and rooting limits before assuming an application will correct the crop response."
            }
          }
        ]
      }
    },
    {
      id: "crop-observation",
      index: 3,
      title: "Crop observation",
      eyebrow: "Module 03",
      description: "Use a repeatable crop-walk sequence to scout by growth stage, compare variability, and turn visible symptoms into a testable field question.",
      lessons: [
        {
          id: "scouting-by-stage",
          title: "Scout by growth stage",
          duration: "26 min",
          kicker: "Timely field intelligence",
          summary: "Build scouting visits around crop growth stage, grower priorities, risk windows, and field history so observations lead to timely, relevant next checks.",
          outcomes: [
            "Prepare a purposeful, repeatable crop walk that respects the field context and agreed observation priorities.",
            "Prioritise observations by crop stage, field risk, and the practical decision they must inform.",
            "Use a consistent route that captures field variability instead of only convenient or striking plants.",
            "Record enough context for another advisor to locate, understand, and revisit the observation."
          ],
          sections: [
            {
              heading: "Prepare the crop walk before entering the field",
              body: "A useful crop walk begins before the first plant is inspected. Clarify the grower\u2019s concern, the decision the visit should inform, crop and variety, planting date or stage, field history, recent weather, recent operations, and the route or reporting expectation. Gather only the tools and records needed for the agreed purpose, use current authorised local resources when they are needed, and make the visit repeatable by recording the date, observer, and starting reference. This preparation stops a field walk from becoming an unstructured search for a familiar symptom.",
              callout: "Field discipline: define the decision and route first; let observations test the question rather than confirm the first explanation."
            },
            {
              heading: "Let crop stage set the observation agenda",
              body: "The same organism, symptom, or management issue can carry different consequences at different growth stages. Plan visits around critical windows for stand establishment, canopy development, reproduction, and harvest readiness, while retaining a whole-field view. Add field-specific signals such as recent weather events, historic problem areas, irrigation or drainage differences, and prior crop pressure. Crop stage helps the observer decide what to inspect; it does not remove the need to compare areas or question assumptions."
            },
            {
              heading: "Walk for contrast, not convenience",
              body: "Start at the field edge for orientation, then move into the field using a route that crosses changes in soil, topography, crop vigour, and management history. Include a reference healthy area, a typical area, and an unusual or affected area where possible. Compare plants at a similar stage and record where the observation sits in the field. Photographs, counts, simple maps, and notes are strongest when they preserve date, location, scale, and the relationship between the observed crop and its comparison.",
              callout: "A scouting observation gains value when it links crop stage, route, distribution, incidence, severity, and the context that could challenge a plausible driver."
            },
            {
              heading: "Separate incidence from severity",
              body: "Incidence describes how widely an issue occurs; severity describes how strongly affected individual plants or plant parts are. Both matter, and neither confirms a cause. A severe issue in a few plants and a mild issue across much of the field create different evidence questions. Record the observation unit, the crop stage, the field pattern, and the healthy or typical comparison before deciding whether more evidence, repeat monitoring, or qualified support is needed."
            }
          ]
        },
        {
          id: "diagnose-variability",
          title: "Diagnose field variability",
          duration: "25 min",
          kicker: "Evidence-led diagnosis",
          summary: "Use patterns, matched plant examination, root-zone context, and management history to test competing explanations for variable crop performance.",
          outcomes: [
            "Generate more than one plausible explanation for a crop pattern without treating a visual cue as a diagnosis.",
            "Select matched observations that can differentiate soil, water, management, and crop-health explanations.",
            "Communicate a working explanation with confidence proportional to the evidence and consequence."
          ],
          sections: [
            {
              heading: "Use the pattern as a clue",
              body: "Field patterns can suggest where to look next: straight lines may point to equipment or application patterns; patches may align with soil, drainage, or crop-health distribution; field edges may indicate traffic, compaction, or off-target exposure. Observe patterns first across the field community, then on individual plants, then on plant parts and roots where appropriate. A pattern is a clue, not proof. Test it against crop stage, plant condition, root-zone context, time development, and management records."
            },
            {
              heading: "Test competing explanations",
              body: "Name at least two plausible explanations, then choose observations that could distinguish them. For example, compare roots and soil condition at matched crop stages, nearby healthy plants, recent water or management changes, and distribution relative to field features. Ask which observation would be difficult to explain if the first explanation were true. This reduces the risk of recommending a response that only fits the first explanation considered."
            },
            {
              heading: "State certainty honestly",
              body: "Classify conclusions as observed, consistent with, or unconfirmed. Where evidence is incomplete, identify the next sample, matched observation, repeat crop walk, current authorised source, or specialist support needed to refine the working explanation. Growers can act more confidently when they understand both the bounded next step and the evidence limits behind it.",
              callout: "Good diagnosis is not a quick label; it is a transparent argument that links evidence to the next decision."
            }
          ]
        },
        {
          id: "repeatable-crop-walk-sequence",
          title: "Run a repeatable crop-walk sequence",
          duration: "28 min",
          kicker: "Route, compare, review",
          summary: "Use the same five-stage sequence at each visit so field evidence can be compared over time, discussed with growers, and reviewed by another advisor.",
          outcomes: [
            "Frame a crop-walk question and select a route that deliberately crosses meaningful field variation.",
            "Record reference healthy, typical, and unusual areas using comparable crop-stage and location notes.",
            "Separate observation, grower report, working explanation, and unknown evidence in the crop-walk note.",
            "Set a bounded recheck, qualified referral, or current authorised information step without prescribing treatment."
          ],
          sections: [
            {
              heading: "1. Frame the walk and agree the route",
              body: "Write the question that matters for this visit: \u201CWhat must be observed to decide whether this pattern is changing, widespread, or likely linked to a field condition?\u201D Choose a route that is systematic, zig-zag, boundary-to-interior, or locally agreed and repeatable. Mark the entry point and planned comparison positions. The route does not need to cover every plant; it needs to give an honest view of meaningful variation that can be used again at the next visit."
            },
            {
              heading: "2. Observe reference, typical, and unusual areas",
              body: "At each position, record crop stage, location, crop condition, soil or water context that is visible, and field pattern. In the reference area, record what normal or healthier crop condition looks like at the same stage. In the typical area, record what represents the main field condition. In the unusual area, record the difference without naming a cause. Use the same observation categories at all three positions so the comparison is fair rather than anecdotal.",
              callout: "Do not make the most damaged plant the whole story. A reference and a typical area show whether the unusual observation is truly different."
            },
            {
              heading: "3. Sort the evidence before explanation",
              body: "Sort the note into four parts: what you observed, what the grower or record reports, the working explanation that is consistent with the evidence, and what remains unknown. Then name at least one competing explanation and the evidence that could distinguish it. A crop walk is complete when another advisor can see why the evidence supports a question, not when a cause has been declared too early."
            },
            {
              heading: "4. Recheck, compare, or refer",
              body: "End with a single bounded next step: revisit the same marked areas, compare with weather or field records, collect or request authorised diagnostic evidence, consult a current authorised source, or seek qualified extension, crop-health, or specialist support. Record the review point and what would change the working explanation. This learning sequence does not identify a pathogen, select a product, set a threshold, or prescribe treatment.",
              callout: "Source-informed practice: effective crop scouting combines preparation, systematic in-field observation, accurate documentation, and clear reporting; crop diagnosis uses patterns, time development, and case history rather than an image alone."
            }
          ]
        }
      ],
      assessment: {
        id: "crop-observation-check",
        title: "Crop observation check",
        description: "Demonstrate growth-stage-aware scouting and a disciplined approach to diagnosing field variability.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "co-1",
            prompt: "What is the principal reason to plan crop scouting around growth stages?",
            options: [
              { id: "a", label: "Crop stage helps identify the risks and decisions that are timely and relevant." },
              { id: "b", label: "It removes the need to consider weather or field history." },
              { id: "c", label: "It guarantees every field will need the same intervention." },
              { id: "d", label: "It allows advisors to inspect only field edges." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Growth stage provides a decision-focused agenda for scouting while field history and weather remain essential context.",
              incorrect: "Growth stage helps prioritise the risks and management decisions that are timely for the crop."
            }
          },
          {
            id: "co-2",
            prompt: "A symptom appears in a straight band parallel to the tramlines. What should the advisor do next?",
            options: [
              { id: "a", label: "Conclude immediately that a pathogen is responsible." },
              { id: "b", label: "Compare the pattern with equipment, application, and traffic records while checking plants and soil." },
              { id: "c", label: "Ignore the pattern because all variability is random." },
              { id: "d", label: "Sample only one severely affected plant." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. The pattern is a useful clue that should be tested against application, equipment, and field evidence.",
              incorrect: "A straight band is a clue. Test it against equipment, application, traffic, plant, and soil evidence before diagnosing."
            }
          },
          {
            id: "co-3",
            prompt: "Which statement best communicates an evidence-limited field diagnosis?",
            options: [
              { id: "a", label: "This is certainly one cause, so no further checks are needed." },
              { id: "b", label: "The field has variability, but the cause does not matter." },
              { id: "c", label: "The observed pattern is consistent with this cause; confirm with these additional checks before a high-risk intervention." },
              { id: "d", label: "A confident recommendation should never mention uncertainty." }
            ],
            correctOptionId: "c",
            feedback: {
              correct: "Correct. The statement connects the evidence, a plausible explanation, and a proportionate next verification step.",
              incorrect: "A professional diagnosis distinguishes what is observed, what is likely, and what needs verification before a high-risk response."
            }
          },
          {
            id: "co-4",
            prompt: "Which scouting record best allows a later advisor to compare a developing problem with the original observation?",
            options: [
              { id: "a", label: "A photograph without location, crop stage, or date." },
              { id: "b", label: "Mapped or identified locations, crop stage, incidence and severity, healthy comparisons, and recent weather or management context." },
              { id: "c", label: "A note that the crop looked poor somewhere in the field." },
              { id: "d", label: "Only the suspected cause, recorded before plant or soil observations." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. A comparable scouting record preserves location, stage, distribution, severity, healthy contrasts, and the field context needed to test whether the pattern changed.",
              incorrect: "A useful follow-up record preserves where and when the issue was seen, how widely and severely it occurred, and the crop, weather, and management context."
            }
          }
        ]
      }
    },
    {
      id: "vegetable-production-planning",
      index: 4,
      title: "Vegetable production planning",
      eyebrow: "Module 04",
      description: "Build a farm-context evidence picture, identify planning gaps, and turn climate, site, water, market, operational, and grower factors into a reviewable vegetable-production plan.",
      lessons: [
        {
          id: "build-the-rich-picture",
          title: "Build the rich picture",
          duration: "29 min",
          kicker: "Planning the whole system",
          summary: "Use a rich picture and planning evidence ledger to make visible the farm goals, resources, constraints, and unknowns that shape a vegetable-production decision before choosing a crop, variety, or field layout.",
          outcomes: [
            "Frame a crop-production decision around the grower\u2019s purpose, practical objective, and consequences of being wrong.",
            "Identify climatic, edaphic, topographic, economic, biological, operational, and knowledge factors that shape vegetable production.",
            "Use planning questions to reveal constraints and evidence gaps beyond location, soil quality, and water availability.",
            "Create a farm-context picture that connects observed conditions, reported context, uncertainties, and next evidence steps."
          ],
          sections: [
            {
              heading: "Start with the farm purpose and decision",
              body: "Before comparing crops or layouts, ask what the grower is trying to achieve, who will use or buy the crop, what time frame matters, what resources are genuinely available, and what decision needs to be made now. State the consequence of an unsupported choice: for example, a crop selected without understanding access, water reliability, labour, market requirements, or seasonal exposure may create a problem that a soil observation alone cannot solve. This first step keeps the plan grower-centred and prevents the advisor from supplying a generic answer to a context-specific question.",
              callout: "Planning discipline: a crop option is not a recommendation until its claimed fit can be traced to farm-context evidence."
            },
            {
              heading: "See the system before the plot",
              body: "A rich picture is a sketch or map that brings together the elements and relationships to consider before an intervention. In vegetable production, it prevents planning from narrowing too early to a suitable soil or a nearby water source. Include the field and access route, water point, drainage direction, low or exposed areas, family or hired labour, buyers, neighbouring crops, seasonal hazards, available equipment, existing records, and the farmer\u2019s knowledge. Label what is directly observed, what is reported, and what is still unknown.",
              callout: "Planning is strongest when the field is understood as a production-and-market system, not as soil alone or a generic crop list."
            },
            {
              heading: "Trace resources and constraints through the farm context",
              body: "Follow the proposed production activity through the farm. Trace how a crop would move from field access to planting material, water source, labour, harvest, handling, and buyer or household use. Ask what conditions are seasonal, what is fixed, what has changed since the last season, and which claims need current verification. Climate, rainfall pattern, heat or cold exposure, water source, drainage, field history, soil condition, nearby crops, access, finance, skills, labour, harvest handling, and market requirements are connected evidence domains rather than separate checklist items."
            },
            {
              heading: "Use the six planning lenses",
              body: "Work through six connected lenses. Edaphic factors include soil condition, colour, structure, texture, porosity, pH, nutrient content, organic matter, soil life, and access to testing. Topographic factors include location, access, transport route, slope, drainage, and elevation. Economic factors include market, seasonal price and quantity changes, access to inputs, finance, information, land, labour, equipment, and locally available materials. Biological factors include field history, problem history, nearby crops, biodiversity, and ecosystem observations. Add operational factors such as safe access, handling capacity, and recordkeeping, then assess the farmer\u2019s skills, prior training, farming experience, learning preferences, and access to communication tools. For each lens, write the supporting evidence and the evidence gap; do not fill a gap with an assumption."
            }
          ]
        },
        {
          id: "turn-site-appraisal-into-plan",
          title: "Turn a site appraisal into a field plan",
          duration: "30 min",
          kicker: "From observation to action",
          summary: "Translate field history, site and water checks, crop options, operational capacity, and household or market purpose into an agreed, reviewable vegetable-production plan.",
          outcomes: [
            "Conduct a field appraisal that covers location, history, soil, water, drainage, exposure, access, and biological pressures.",
            "Compare crop options using field evidence, season, grower preference, operational capacity, and market or household purpose without overclaiming fit.",
            "Co-design a field layout and activity record that identifies assumptions, constraints, review points, and current local guidance needed before implementation."
          ],
          sections: [
            {
              heading: "Appraise the site in sequence",
              body: "Begin with field location and access: how will people, tools, inputs, and harvested produce move safely and realistically? Review the field\u2019s crop and management history, recurrent problems, neighbouring practices, and crops grown around it. Then document soil profile and visible condition, mapped water source and seasonal availability, drainage and exposure, existing infrastructure, and relevant crop, handling, market, or household constraints. If a factor is reported rather than observed or verified, label it as such. A sound appraisal makes it possible to see which evidence must be collected before a crop or layout decision is treated as ready.",
              callout: "A plan should be made with the farmer, using a map or crop planner that makes site conditions, intended layout, evidence gaps, and review points visible."
            },
            {
              heading: "Compare options before calling one a fit",
              body: "Compare possible crop and variety options against the same farm-context evidence: season and exposure, soil and root-zone observations, available and suitable water evidence, field history, crop-health risk, labour and skill capacity, harvest and handling capacity, grower preference, and realistic household or market purpose. Then identify the option\u2019s strongest evidence, its key uncertainty, and the source needed to close that gap. Use current authorised local crop and variety guidance, laboratory interpretation, buyer requirements, and qualified support where they are relevant. This exercise does not select a crop, variety, layout dimension, input, timing, or field operation from a generic checklist."
            },
            {
              heading: "Create an evidence-backed, reviewable plan",
              body: "Turn the agreed context into a plan with four visible parts: the farm objective; the evidence that supports the current option; the gaps or constraints that must be resolved; and the review point or referral route. A small commercial plan may need current buyer, quality, handling, finance, and access evidence. A household-focused plan may need to clarify food preferences, labour availability, water access, and practical care capacity. In both cases, record who will verify each unknown, where the information will come from, and what would cause the plan to be revised. This makes planning an accountable learning process rather than a one-time recommendation."
            }
          ]
        },
        {
          id: "recognise-evidence-gaps-before-selection",
          title: "Recognise evidence gaps before crop selection",
          duration: "24 min",
          kicker: "Pause before claiming fit",
          summary: "Use an evidence-gap screen to distinguish a promising crop idea from a crop decision that has sufficient farm-context support.",
          outcomes: [
            "Separate known facts, grower reports, assumptions, and evidence gaps in a proposed crop-selection decision.",
            "Identify which missing evidence could materially change the crop, variety, timing, or field-use decision.",
            "Choose a proportionate information, recheck, or qualified-referral step before implementation."
          ],
          sections: [
            {
              heading: "Build an evidence ledger, not a confident narrative",
              body: "For each proposed crop option, create four columns: observed or verified evidence, reported context, assumptions, and unknowns. A soil result without its sampling context, a nearby water source without current suitability evidence, a market conversation without current requirements, or a crop list without season and labour context belongs in a different column from verified information. This distinction is especially important when an attractive option is being treated as a decision before its weak points have been examined."
            },
            {
              heading: "Prioritise gaps that could change the decision",
              body: "Not every missing detail has the same consequence. Ask whether the gap could change crop suitability, crop or variety availability, timing, root-zone or water feasibility, handling capacity, market or household value, safety, legality, or the grower\u2019s ability to carry out the plan. Prioritise the gap that could reverse the decision or create the greatest avoidable risk. Then identify the appropriate source: a mapped observation, representative test and interpretation, current local guide, buyer requirement, grower record, or qualified specialist support.",
              callout: "An evidence gap is not a failure of planning. It is a reason to pause an unsupported claim and make the next enquiry visible."
            },
            {
              heading: "State the decision boundary and review route",
              body: "End the planning conversation by naming what can be said now and what cannot yet be claimed. Record a conditional next step, the evidence owner, the review time, and the condition that would change the plan. Use current, authorised local information for crop-selection, input, water, market, regulatory, or safety decisions that have meaningful consequences. This learning sequence does not recommend a crop, variety, input, field layout, timing, or market commitment."
            }
          ]
        }
      ],
      assessment: {
        id: "vegetable-production-planning-check",
        title: "Vegetable production planning check",
        description: "Apply the document\u2019s rich-picture framework and site-appraisal checklist to an actionable vegetable-production plan.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "vp-1",
            prompt: "What is the main purpose of a rich picture in vegetable-production planning?",
            options: [
              { id: "a", label: "To draw an attractive image of the finished vegetable plot." },
              { id: "b", label: "To show the important field, household, market, and environmental elements and how they influence each other." },
              { id: "c", label: "To replace all field observations with a single soil test." },
              { id: "d", label: "To select a variety before checking the farm context." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. A rich picture makes the relevant system elements and relationships visible before an intervention is planned.",
              incorrect: "A rich picture is a planning view of the situation: it links field, environmental, economic, biological, and knowledge factors to decisions."
            }
          },
          {
            id: "vp-2",
            prompt: "A farmer has fertile soil and a reliable water source. Which additional question is essential before selecting the vegetable calendar?",
            options: [
              { id: "a", label: "Which month is flooding or typhoon risk most likely to occur?" },
              { id: "b", label: "Which colour should be used for the signboard?" },
              { id: "c", label: "Can the field be considered risk-free because water is available?" },
              { id: "d", label: "Should climate be ignored if the soil is rich in organic matter?" }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Seasonal flood and typhoon risk can change crop timing, field protection, and the practicality of an otherwise suitable site.",
              incorrect: "Planning must test seasonal hazards such as flooding and typhoon exposure as well as soil and water resources."
            }
          },
          {
            id: "vp-3",
            prompt: "Which set of observations best represents an edaphic or soil appraisal before vegetable production?",
            options: [
              { id: "a", label: "Soil pH, texture, structure, porosity, organic matter, and soil life." },
              { id: "b", label: "Only the distance from the farm to the market." },
              { id: "c", label: "The farmer\u2019s phone model and nearby buyers." },
              { id: "d", label: "Only the crop price in the last month." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. An edaphic appraisal examines the physical, chemical, and biological condition of the soil that will support the crop.",
              incorrect: "The soil appraisal should include pH, texture, structure, porosity, organic matter, nutrient condition, and biological activity."
            }
          },
          {
            id: "vp-4",
            prompt: "Which action most clearly turns a site appraisal into a usable vegetable-production plan?",
            options: [
              { id: "a", label: "Choose the most popular vegetable without discussing the field with the farmer." },
              { id: "b", label: "Use site, season, water, soil, purpose, and farmer preference to agree crop choice, bed layout, irrigation, and follow-up records." },
              { id: "c", label: "Delay all layout decisions until after harvest." },
              { id: "d", label: "Use the same plot design for every household and commercial field." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. A practical plan is co-designed from observed conditions and covers crop choice, layout, irrigation, management, and recordkeeping.",
              incorrect: "Translate the appraisal into an agreed plan with crop selection, layout, irrigation, management choices, and a record for checking progress."
            }
          }
        ]
      }
    },
    {
      id: "cost-planning-and-decisions",
      index: 5,
      title: "Cost planning and decisions",
      eyebrow: "Module 05",
      description: "Turn a vegetable-production objective into traceable quantities, current cost evidence, uncertainty-aware return ranges, and a reviewable decision to proceed, revise, or defer.",
      lessons: [
        {
          id: "set-objectives-map-activities",
          title: "Frame the enterprise and traceable baseline",
          duration: "30 min",
          kicker: "Plan before spending",
          summary: "Establish a clear production objective, map the activity sequence, and build a traceable baseline for quantities, costs, returns, sources, and assumptions.",
          outcomes: [
            "Write a production objective that states crop, area, season, intended production context, and the decision the estimate will support.",
            "Estimate plant numbers and activity quantities from a measured field area and clearly stated basis.",
            "Map crop-cycle tasks, resources, timing, and cost categories from preparation through harvest and handling.",
            "Separate verified figures, supplier or grower reports, assumptions, and evidence gaps in a planning ledger."
          ],
          sections: [
            {
              heading: "Start with a measurable production objective",
              body: "Cost planning begins with a specific objective rather than a general desire to grow vegetables. State the intended crop enterprise, measured area, growing period, production system, intended outlet or household purpose, and the decision the plan must support. In the document example, the objective is to establish a tomato crop on a measured 500 m\xB2 field during the dry season. A measurable objective gives every later quantity, task, cost, and return estimate a clear basis\u2014and makes it possible to recognise when a quoted cost or projected return belongs to a different plan.",
              callout: "A cost estimate is only as useful as its production objective, field area, time period, stated unit, and source basis."
            },
            {
              heading: "Translate field geometry into a quantity basis",
              body: "Use measured field geometry and current authorised crop guidance to make a first estimate of crop scale. The document illustrates how a guide density can be converted to a measured field area and then checked against workable beds, paths, plant positions, and replacement capacity. Record the unit and calculation basis next to every quantity. This prevents a figure taken from a different crop, production system, pack size, field size, or season from becoming an unexamined cost assumption."
            },
            {
              heading: "Map the work before pricing it",
              body: "Create a crop-cycle task map from preparation through harvest and handling. For each task, identify resources, timing, unit, expected quantity, whether the cost varies with the plan, whether it is an existing or committed resource, and the evidence needed to price it. Compare source quotes only after the scope is the same: an item or service description, specification, unit, quantity, quality or condition, availability, delivery or collection terms, stated charges, validity period, and date. A lower number is not automatically a lower comparable cost when the underlying quantity, condition, terms, or timing differs.",
              callout: "Quote-comparison discipline: compare like with like, keep the quote date and terms, and label the decision still waiting on evidence."
            }
          ]
        },
        {
          id: "compute-costs-test-returns",
          title: "Build and challenge the cost-return view",
          duration: "34 min",
          kicker: "Quantity, cost, and decision",
          summary: "Calculate traceable quantities, compare current cost evidence, state the return assumptions, and challenge a plan when the result depends on weak or outdated information.",
          outcomes: [
            "Calculate bed, plant, seedling, material, labour, and other activity quantities from the stated field layout and unit basis.",
            "Use current, comparable quote evidence and record availability, stated charges, terms, and confidence limits rather than a price alone.",
            "Compare projected costs with clearly labelled return assumptions and identify the figures that could materially change the plan."
          ],
          sections: [
            {
              heading: "Calculate quantities from the field layout",
              body: "Work from dimensions rather than guesses. In the document\u2019s 20 m by 25 m tomato example, a 1 m bed plus a 0.5 m canal requires 1.5 m across the field, so 25 m \xF7 1.5 m gives 16 whole beds. Leave 0.5 m at each end for path and drainage, producing a 19 m bed length. The calculation shows how a material quantity and plant estimate must be traceable to the physical plan. Record the formula, rounded working unit, and uncertainty\u2014for example, an unverified field measurement or packaging constraint\u2014beside the total.",
              callout: "Use whole, workable units. A fractional bed, partial pack, unconfirmed delivery charge, or mismatched quote cannot be treated as a final production cost without a clear adjustment."
            },
            {
              heading: "Build a comparable cost view",
              body: "Price each required resource only after checking that the quoted item or service matches the planned unit and specification. Use the quote-comparison worksheet to record source reference, quantity, unit, stated price, additional charges, availability, delivery or collection, validity, terms, and relevant quality or evidence gap. A planning allowance may be used only when it is stated as an assumption and is later reviewed against actual evidence. Include labour, materials, equipment or services, transport or access needs, and other resources identified in the activity plan; do not make a projected margin appear stronger by omitting a known cost category."
            },
            {
              heading: "Test projections without calling them promises",
              body: "Estimate potential return with a stated production, quality, handling, and price basis rather than assuming every plant will perform or every unit will sell at one value. Place each assumption beside its source and date, then ask what happens if a key quantity, cost, yield, or return assumption is different. A projection is a planning aid, not a promise. If projected costs are high relative to evidence-backed return assumptions, review the scope, quantities, timing, source terms, operational capacity, or decision to defer. Store the baseline, quotes, actual costs, and outcome evidence so the next estimate can improve."
            }
          ]
        },
        {
          id: "stress-test-uncertainty-and-revise",
          title: "Stress-test uncertainty and revise the plan",
          duration: "28 min",
          kicker: "Assumptions, sensitivity, decision boundary",
          summary: "Test which uncertain assumptions matter most, communicate the decision boundary honestly, and revise or defer a plan when its expected return is not supported by current evidence.",
          outcomes: [
            "Identify the cost, quantity, yield, timing, and return assumptions that have the greatest influence on a planning conclusion.",
            "Use a simple low, expected, and high evidence range to test the direction of risk without presenting a forecast as fact.",
            "Explain a revision, deferral, or request for qualified business support using traceable assumptions and a clear review point."
          ],
          sections: [
            {
              heading: "Make uncertainty visible",
              body: "Place an uncertainty marker beside every figure that is estimated, reported, outdated, incomplete, or dependent on a condition outside the plan. Common high-influence assumptions include quantity, availability, delivered or collected cost, labour capacity, crop establishment, harvestable output, quality, handling loss, and the return basis. Do not hide uncertainty by replacing it with a single confident number. The advisor\u2019s task is to identify which uncertain assumption could most change the decision and how it can be checked."
            },
            {
              heading: "Use ranges to challenge the planning conclusion",
              body: "A simple sensitivity check changes one clearly labelled assumption at a time\u2014for example, a lower, expected, and higher cost or return basis\u2014while recording what remains unchanged. The purpose is not to predict the future or declare profitability. It is to discover whether the plan only works under one optimistic assumption, which input or return evidence deserves current verification, and whether several uncertainties could move together. If key assumptions are unsupported or a projected shortfall is material, the appropriate response may be to revise the plan, reduce or phase the scope, seek current local business or market support, or defer the commitment.",
              callout: "A plan that changes when one uncertain figure changes is not necessarily wrong; it needs a clearer decision boundary and a stronger evidence source."
            },
            {
              heading: "Record the revision decision and learning loop",
              body: "Close the analysis with a short decision note: what the current evidence supports; which quote, production, or return assumptions remain uncertain; what revision or pause is proposed; who will verify the next fact; and when the plan will be reviewed. Keep projected and actual values separate. A learner should not use this activity to endorse a supplier, recommend an input, guarantee a return, commit funds, or replace qualified local financial, market, technical, or legal advice."
            }
          ]
        }
      ],
      assessment: {
        id: "cost-planning-and-decisions-check",
        title: "Cost planning and decisions check",
        description: "Apply the document\u2019s objective, activity, quantity, cost, and return calculations to a vegetable-production decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "cp-1",
            prompt: "Which production objective gives the strongest basis for a vegetable cost plan?",
            options: [
              { id: "a", label: "Grow some tomatoes whenever there is spare time." },
              { id: "b", label: "Establish a tomato crop on a measured 500 m\xB2 field during the dry season." },
              { id: "c", label: "Buy inputs first, then decide what crop will be grown." },
              { id: "d", label: "Use the same plant population for every field without measuring it." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Crop, measured area, and timing give later resource and cost estimates a defined basis.",
              incorrect: "A usable production objective specifies the crop, a measurable production area, and the relevant season or production context."
            }
          },
          {
            id: "cp-2",
            prompt: "A field is 25 m wide. Beds are 1 m wide and each canal is 0.5 m wide. How many whole beds fit across the field?",
            options: [
              { id: "a", label: "12 beds" },
              { id: "b", label: "16 beds" },
              { id: "c", label: "25 beds" },
              { id: "d", label: "50 beds" }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Each bed-and-canal unit is 1.5 m, so 25 \xF7 1.5 gives 16 whole workable beds.",
              incorrect: "Calculate the bed-and-canal unit first: 1 m + 0.5 m = 1.5 m; 25 \xF7 1.5 allows 16 whole beds."
            }
          },
          {
            id: "cp-3",
            prompt: "A layout requires a minimum of 1,216 field plants. Why does the document plan 1,581 seedlings or seeds?",
            options: [
              { id: "a", label: "To allow a 30% safety margin for seedling production and transplanting losses." },
              { id: "b", label: "Because every bed must have three rows." },
              { id: "c", label: "Because seed costs should always be tripled." },
              { id: "d", label: "To avoid checking seed-tray capacity." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. The 30% allowance provides a practical safety net for losses before plants reach the field.",
              incorrect: "The planned number includes a 30% allowance so that seedling-production and transplanting losses do not reduce the required field population."
            }
          },
          {
            id: "cp-4",
            prompt: "What should an advisor do when calculated production costs are too high compared with plausible returns?",
            options: [
              { id: "a", label: "Proceed without recording the figures because market prices may improve." },
              { id: "b", label: "Review the plan, identify ways to lower avoidable costs or adjust the strategy, and retain the cost-and-return record." },
              { id: "c", label: "Increase the expected yield estimate until the plan looks profitable." },
              { id: "d", label: "Ignore labour, equipment, and crop-protection costs." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. The document\u2019s decision cycle requires reviewing and revising a plan when expected benefits do not justify its costs.",
              incorrect: "When the financial case is weak, review the costs and strategy rather than changing assumptions or omitting real resources."
            }
          }
        ]
      }
    },
    {
      id: "crop-and-variety-selection",
      index: 6,
      title: "Crop and variety selection",
      eyebrow: "Module 06",
      description: "Select crops and varieties with farmers by balancing crop family, rotation, local adaptability, market preference, and practical production knowledge.",
      lessons: [
        {
          id: "use-crop-families-to-plan-rotation",
          title: "Use crop families to plan rotation",
          duration: "22 min",
          kicker: "Choose with the crop system in mind",
          summary: "Recognise major vegetable families and use the family relationship to plan field layout, crop rotation, and pest, disease, and nutrient-risk management.",
          outcomes: [
            "Identify major vegetable families and representative crops relevant to field planning.",
            "Explain why family groupings matter when designing a rotation.",
            "Use crop family knowledge to anticipate management and production risks before planting."
          ],
          sections: [
            {
              heading: "Know why the crop choice matters",
              body: "Choosing what to plant affects field layout, day-to-day crop management, pest and disease strategy, and the rotation plan. Vegetable crops can offer several crop cycles per year because many have short production periods, but they can also respond quickly to environmental stress and pest or disease attack. Diversifying crops and varieties is therefore a production-risk decision as well as a market decision.",
              callout: "Crop and variety selection should fit both the market opportunity and the risk profile of the field and season."
            },
            {
              heading: "Read the vegetable family",
              body: "Vegetable families group crops with related characteristics. The source document highlights Solanaceae, including eggplant, hot pepper, sweet pepper, and tomato; Brassicaceae, including cauliflower, broccoli, pechay, kale, and cabbage; Fabaceae, including cowpea, mungbean, snap bean, and yardlong bean; Cucurbitaceae, including squash, cucumber, bitter gourd, bottle gourd, ridge gourd, melon, and watermelon; Poaceae, including sweet corn and rice; and Malvaceae, represented by okra. It also lists Amaryllidaceae such as onion, garlic, leek, and chive; Asteraceae such as lettuce; Caricaceae such as papaya; Convolvulaceae such as sweet potato and kangkong; Amaranthaceae such as amaranth, beet, chard, and spinach; Apiaceae such as carrot, coriander, parsley, and celery; and Lamiaceae such as mint, basil, rosemary, and thyme."
            },
            {
              heading: "Rotate to interrupt problems",
              body: "Family knowledge is important for crop rotation because repeated related crops can contribute to the build-up of pests and diseases and to nutrient depletion. A rotation plan should therefore record the current and previous crop families, not only individual crop names. Use this information with field history, nearby crop pressure, and the next intended crop to decide whether a different family offers a better risk-managed option."
            }
          ]
        },
        {
          id: "match-variety-to-market-and-site",
          title: "Match variety to market and site",
          duration: "28 min",
          kicker: "Adaptability and acceptability",
          summary: "Develop crop-and-variety selection criteria that combine buyer preference, field conditions, season, elevation, farmer experience, and reliable local product information.",
          outcomes: [
            "Define buyer-facing variety characteristics such as size, shape, colour, flavour, firmness, and nutritional quality.",
            "Assess variety adaptability against local environmental conditions, elevation, and growing-season temperatures.",
            "Involve farmers and local information sources in a documented crop-and-variety decision."
          ],
          sections: [
            {
              heading: "Start with market acceptability",
              body: "Varieties must have characteristics desired by buyers. These can include size, shape, colour, flavour, firmness, and nutritional quality. Visit vegetable markets and speak with vendors and collectors to understand which characteristics are accepted, which products are consistently available, and where a market opportunity may exist. A high-yielding variety that buyers do not accept may not deliver the expected return.",
              callout: "A variety decision should make the buyer\u2019s preferred product characteristics explicit before seed is purchased."
            },
            {
              heading: "Test adaptability against the local site and season",
              body: "A variety must perform under the range of environmental conditions expected in the assignment area and during the growing season. Review last year\u2019s meteorological conditions and current forecasts or seasonal provisions. Elevation is also a useful planning clue: the document groups vegetables as low elevation below 300 metres above sea level, mid elevation from above 300 to 1,000 metres, and high elevation from above 1,000 to below 2,500 metres. Some crops, including tomato, cucumber, sweet pepper, lettuce, cabbage, cauliflower, and broccoli, are identified as variety dependent, so local seed-supplier information is essential."
            },
            {
              heading: "Decide with the farmer and reliable information",
              body: "Discuss crop and variety options with the farmer when starting a demonstration or production cycle. Check what has worked for the key farmer and farmers nearby, what crops the farmer already knows, and what information they can access. Advisors should also make sure they can obtain reliable product and technical information from local vendors, agro-dealers, sales teams, or local seed suppliers. The final choice should document market preference, adaptability, crop-family implications, farmer capability, and the evidence used."
            }
          ]
        }
      ],
      assessment: {
        id: "crop-and-variety-selection-check",
        title: "Crop and variety selection check",
        description: "Apply crop-family, rotation, adaptability, market-preference, and farmer-participation criteria to a defensible crop-and-variety decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "cv-1",
            prompt: "Why should an advisor identify the vegetable family of crops already grown in a field before recommending the next crop?",
            options: [
              { id: "a", label: "Related crops can contribute to pest, disease, and nutrient-risk build-up when repeatedly grown in the same sequence." },
              { id: "b", label: "All crop families require identical management." },
              { id: "c", label: "Family identity replaces the need to review field history." },
              { id: "d", label: "Crop rotation is unnecessary for vegetables with short cycles." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Family-aware rotation helps interrupt related pest and disease pressure and avoids repeatedly placing similar nutrient demands on the field.",
              incorrect: "Crop family matters because repeated related crops can contribute to pest, disease, and nutrient-risk build-up in a rotation."
            }
          },
          {
            id: "cv-2",
            prompt: "Which criterion is most directly linked to market acceptability when selecting a variety?",
            options: [
              { id: "a", label: "The buyer\u2019s desired size, shape, colour, flavour, firmness, and nutritional quality." },
              { id: "b", label: "Only the number of crops grown in the prior year." },
              { id: "c", label: "Whether a variety has the longest maturity period." },
              { id: "d", label: "The colour of the seed packet." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Market acceptability is about the product characteristics that vendors, collectors, and buyers prefer.",
              incorrect: "Use direct market information to identify the size, shape, colour, flavour, firmness, and nutritional characteristics buyers want."
            }
          },
          {
            id: "cv-3",
            prompt: "What is the most appropriate way to assess whether a tomato variety is suitable for a specific assignment area?",
            options: [
              { id: "a", label: "Assume all tomato varieties are equally adapted at every elevation and season." },
              { id: "b", label: "Compare the variety\u2019s traits with local elevation, expected temperatures, seasonal conditions, and reliable supplier information." },
              { id: "c", label: "Select the variety only because it has a familiar name." },
              { id: "d", label: "Ignore meteorological history if market demand is high." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. Adaptability requires a fit between the variety, site elevation, growing-season environment, and locally reliable information.",
              incorrect: "Assess variety adaptability against elevation, expected temperatures, seasonal conditions, and local technical or supplier evidence."
            }
          },
          {
            id: "cv-4",
            prompt: "Which decision process best involves the farmer in crop and variety selection?",
            options: [
              { id: "a", label: "Choose the variety alone, then ask the farmer to purchase the inputs." },
              { id: "b", label: "Discuss what has worked locally, farmer experience and preferences, buyer needs, and verified product information before recording the choice." },
              { id: "c", label: "Use only an advisor\u2019s prior preference, regardless of local context." },
              { id: "d", label: "Avoid talking with nearby farmers because their experience is not relevant." }
            ],
            correctOptionId: "b",
            feedback: {
              correct: "Correct. A defensible selection process combines farmer knowledge, nearby experience, buyer requirements, and reliable local information.",
              incorrect: "Involve the farmer and document the evidence: local experience, market requirements, site adaptability, and verified product information."
            }
          }
        ]
      }
    },
    {
      id: "factors-affecting-crop-yield",
      index: 7,
      title: "Factors affecting crop yield",
      eyebrow: "Module 07",
      description: "Connect seed genetics, climate, soil, and topography to crop performance, yield risk, and practical adaptation decisions.",
      lessons: [
        {
          id: "match-seed-genetics-to-production-goal",
          title: "Match seed genetics to the production goal",
          duration: "22 min",
          kicker: "Yield potential begins with genetics",
          summary: "Distinguish open-pollinated and hybrid seed systems, then use genetic characteristics to select seed that suits the production objective and management context.",
          outcomes: [
            "Explain how genetic and environmental factors jointly affect crop yield.",
            "Distinguish open-pollinated from hybrid seed systems and their seed-saving implications.",
            "Relate seed traits such as yield potential, resistance, maturity, fruit quality, and shelf life to a production objective."
          ],
          sections: [
            {
              heading: "Yield is shaped by genetics and environment",
              body: "Crop yield is affected by two broad groups of factors. Genetic factors are inherent in the plant\u2019s makeup. Environmental factors include climatic or physical conditions, edaphic soil properties, and topographic conditions. Sound advisory work does not treat these as separate checklists: seed potential can only be realised when the crop is matched to the environment and managed appropriately.",
              callout: "A high-potential seed cannot compensate for a poor fit between crop, season, soil, and landscape position."
            },
            {
              heading: "Recognise the seed system",
              body: "Open-pollinated varieties are naturally pollinated by agents such as insects or wind and originate from one parent; when genetic purity is maintained through proper selection, seed can be saved for a following season. Hybrid varieties result from controlled cross-pollination between male and female parents. The document advises that saving hybrid seed is not recommended because the next generation will not reliably reproduce the intended hybrid characteristics."
            },
            {
              heading: "Select traits for the decision in front of you",
              body: "Hybrids may be bred for high yield per unit area or time, pest and disease tolerance or resistance, earlier maturity than open-pollinated varieties, stable and distinct fruit quality, and longer shelf life. These traits are useful only when they address the farmer\u2019s production objective, the local market, the season, and the expected management capacity. Compare the seed characteristics with the crop-and-variety criteria already developed in the learning pathway rather than selecting on potential yield alone."
            }
          ]
        },
        {
          id: "read-environmental-yield-factors",
          title: "Read environmental yield factors",
          duration: "27 min",
          kicker: "Climate, soil, and landscape",
          summary: "Identify the climatic, edaphic, and topographic elements that influence crop growth and use their interactions to plan adaptation in vegetable production.",
          outcomes: [
            "List key climatic, soil, and topographic factors affecting crop growth and development.",
            "Explain how environmental factors interact with genetic potential to influence yield.",
            "Use local environmental information to prepare practical adaptations to climate-related production risk."
          ],
          sections: [
            {
              heading: "Monitor the climatic factors",
              body: "Climatic or physical factors include light or irradiance, temperature, water or moisture supply, air composition, relative humidity, and wind. These factors influence growth and development throughout the crop cycle. Record the expected season, recent weather pattern, and field-level exposure before deciding on crop timing, variety, irrigation, protection, or other management adjustments."
            },
            {
              heading: "Assess the soil and landscape together",
              body: "Edaphic factors include the soil\u2019s physical, chemical, and biological properties. Topographic factors include elevation or altitude and its relationship with temperature, the slope of the land, and location expressed through latitude and longitude. A crop can experience a different yield environment within a short distance when slope, elevation, drainage, soil depth, or exposure change. Link this observation to the soil-context and site-appraisal approaches developed earlier in the pathway.",
              callout: "Environmental interpretation should lead to a practical management decision, not a generic description of conditions."
            },
            {
              heading: "Use relationships to adapt, not merely explain",
              body: "Food production is strongly affected by the three environmental groups and is vulnerable to climate-change phenomena. Understanding the elements and their relationships makes it possible to prepare adaptations in vegetable production. Use locally available product information, agro-dealers or vendors, and local technical support to check crops and varieties suited to the area and season. Then record the planned response to the relevant climate, soil, or topographic risk rather than assuming conditions will remain unchanged."
            }
          ]
        }
      ],
      assessment: {
        id: "factors-affecting-crop-yield-check",
        title: "Factors affecting crop yield check",
        description: "Apply genetic, climatic, soil, and topographic concepts to realistic seed and yield-risk decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "fy-1",
            prompt: "Which statement best distinguishes an open-pollinated variety from a hybrid variety for seed saving?",
            options: [
              { id: "a", label: "Open-pollinated seed can be saved when genetic purity is maintained; saving hybrid seed is not recommended." },
              { id: "b", label: "Hybrid seed always comes from one parent and can be saved indefinitely." },
              { id: "c", label: "Neither seed system has any genetic connection to yield." },
              { id: "d", label: "Open-pollinated varieties are only pollinated by breeders and workers." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Properly maintained open-pollinated seed can retain genetic purity, while hybrid seed does not reliably reproduce the intended hybrid traits in the next generation.",
              incorrect: "Open-pollinated varieties can provide saved seed when selection maintains purity; hybrid seed is produced through controlled crossing and should not normally be saved for the next crop."
            }
          },
          {
            id: "fy-2",
            prompt: "Which trait is a valid reason to consider a hybrid variety for a particular production objective?",
            options: [
              { id: "a", label: "It may be bred for early maturity, disease tolerance or resistance, stable fruit quality, or longer shelf life." },
              { id: "b", label: "It removes the need to consider local climate or soil conditions." },
              { id: "c", label: "It guarantees the same yield under every management system." },
              { id: "d", label: "It allows any saved seed to reproduce the hybrid exactly." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Hybrid traits can support a defined objective, but the variety must still be matched to the local environment and management context.",
              incorrect: "Hybrids may offer useful traits such as earliness, resistance, fruit quality, and shelf life, but they do not remove environmental or management constraints."
            }
          },
          {
            id: "fy-3",
            prompt: "Which group contains only climatic or physical factors identified in the source document?",
            options: [
              { id: "a", label: "Light, temperature, moisture supply, relative humidity, and wind." },
              { id: "b", label: "Soil biological properties, soil chemical properties, and slope." },
              { id: "c", label: "Elevation, latitude, and soil texture." },
              { id: "d", label: "Crop family, seed parentage, and shelf life." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Light, temperature, water or moisture supply, air, relative humidity, and wind are climatic factors in the document\u2019s framework.",
              incorrect: "Climatic factors include light, temperature, water or moisture supply, air composition, relative humidity, and wind."
            }
          },
          {
            id: "fy-4",
            prompt: "Why should an advisor study the relationship among climate, soil, and topography before recommending a crop-management response?",
            options: [
              { id: "a", label: "Because understanding their interactions supports practical adaptation to yield risk and climate-change effects." },
              { id: "b", label: "Because environmental factors affect yield only after harvest." },
              { id: "c", label: "Because one environmental factor always explains all field variability." },
              { id: "d", label: "Because seed genetics have no relationship with environmental conditions." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. The purpose is to use environmental understanding for proactive, context-specific adaptation rather than simply describing conditions.",
              incorrect: "Environmental factors interact with each other and with genetics; understanding those relationships supports practical adaptation to crop-yield risk."
            }
          }
        ]
      }
    },
    {
      id: "climatic-factors-affecting-crop-yield",
      index: 8,
      title: "Climatic factors and crop yield",
      eyebrow: "Module 08",
      description: "Use light, temperature, water, air, humidity, and wind evidence to choose crops, plan seasons, and reduce climate-related yield risk.",
      lessons: [
        {
          id: "plan-with-light-and-temperature",
          title: "Plan with light and temperature",
          duration: "28 min",
          kicker: "Seasonal energy and heat",
          summary: "Connect light and temperature requirements to photosynthesis, crop development, variety choice, and a locally relevant year-round crop calendar.",
          outcomes: [
            "Explain how light quantity, quality, and duration affect plant growth and flowering.",
            "Classify crops by light and photoperiod response when planning a crop calendar.",
            "Match crop and variety temperature requirements to local growing conditions."
          ],
          sections: [
            {
              heading: "Balance growth processes before selecting a crop",
              body: "Plant growth depends on a workable balance among photosynthesis, respiration, and transpiration. Light provides the energy used in photosynthesis, while temperature influences all three processes and affects germination, flowering, fruiting, and the transition from vegetative to reproductive growth. A crop calendar should therefore start with the expected light and temperature pattern, not only a preferred market date.",
              callout: "A year-round crop calendar is a practical climate decision: it matches crop and variety requirements to the most likely local conditions."
            },
            {
              heading: "Read light quantity, quality, and duration",
              body: "Light quantity is the intensity of sunlight and changes through the year. Shade plants need lower intensity, partial-shade plants need moderate intensity, sun plants need high intensity, and some crops tolerate a wide range. Light quality is the wavelength reaching the plant; red and blue light are especially important for plant growth. Light duration is the time a plant is exposed to light. Day-neutral crops such as tomato, pepper, cucurbits, cowpea, okra, French bean, and amaranth have no preferential photoperiod for flowering. Long-day crops such as potato, onion, lettuce, cabbage, cauliflower, radish, spinach, beet, turnip, and carrot need longer light periods, while short-day crops such as sweet potato, Indian spinach, hyacinth bean, cluster bean, and winged bean flower under shorter light periods."
            },
            {
              heading: "Classify temperature fit before planting",
              body: "Temperature affects the speed of respiration: in general, respiration is slower at lower temperature and increases as temperature rises. The source distinguishes cool-season and warm-season vegetable requirements. For example, many cool-season crops such as broccoli, cabbage, radish, spinach, turnip, carrot, cauliflower, pea, and potato have optimum ranges around 15\u201318 \xB0C, while warm-season crops include tomato and sweet pepper around 21\u201324 \xB0C, cucurbits around 18\u201324 \xB0C, and chili, eggplant, okra, sweet potato, and watermelon around 21\u201329 \xB0C. Use locally available varieties bred for the expected light and temperature conditions rather than assuming all varieties share the same adaptation."
            }
          ]
        },
        {
          id: "manage-water-air-humidity-and-wind",
          title: "Manage water, air, humidity, and wind",
          duration: "30 min",
          kicker: "Water relations and exposure",
          summary: "Recognise crop-stage water needs and manage the effects of air, relative humidity, and wind on transpiration, disease pressure, plant condition, and yield.",
          outcomes: [
            "Relate water supply to germination, vegetative growth, flowering, fruiting, and harvest quality.",
            "Explain how air composition and relative humidity affect photosynthesis, transpiration, nutrient uptake, and disease risk.",
            "Identify wind benefits, wind-stress damage, and field-management responses."
          ],
          sections: [
            {
              heading: "Match water supply to the crop stage",
              body: "Water activates enzymes needed for germination; without it, germination will not proceed. During vegetative growth, water supports photosynthesis, and shortage limits food production and causes stunting. At flowering, shortage can cause flowers to abort. During fruiting, water carries calcium from soil to plant tissues; a limitation can contribute to fruit disease such as blossom-end rot. At harvest, water fills plant cells; limited supply can result in lighter produce and shortened shelf life. Water also maintains turgor: when water is inadequate, stomata close, leaves may curl downward, and the plant becomes flaccid rather than turgid.",
              callout: "Do not treat irrigation as a single seasonal quantity\u2014plan it against the crop stage and the yield or quality risk at that stage."
            },
            {
              heading: "Use air and humidity as crop-health signals",
              body: "Air is mostly nitrogen and oxygen, with a small proportion of carbon dioxide, water vapour, and other gases. In photosynthesis, light energy combines carbon dioxide and water to produce sugars and releases oxygen. Relative humidity is the amount of water in air expressed as a percentage. Drier air outside the leaf raises transpiration. Very low humidity can lead to wilting, stunting, small leaves, tip burn, and leaf curl. Very high humidity can reduce nutrient uptake and increase fungal disease risk. Monitor field conditions and disease signals rather than relying on a single humidity reading."
            },
            {
              heading: "Reduce wind stress while preserving benefits",
              body: "Moderate wind can support pollination, replenish carbon dioxide around the crop, and increase photosynthesis. However, wind also increases transpiration; hot winds accelerate drying and may contribute to tip burn. Strong wind can damage seedlings and shoots, cause flower or fruit drop, uproot plants, and puncture tissues that become entry points for pathogens. Practical management includes reducing wind velocity with windbreaks, supporting crops with trellises and tying, trapping soil particles with mulch or cover crops, and aligning field layout with the wind direction where possible."
            }
          ]
        }
      ],
      assessment: {
        id: "climatic-factors-affecting-crop-yield-check",
        title: "Climatic factors and crop yield check",
        description: "Apply light, temperature, water, humidity, and wind concepts to year-round crop planning and climate-risk management decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "cf-1",
            prompt: "A grower is preparing a calendar for a crop that does not require a particular day length to flower. Which group contains day-neutral examples from the source document?",
            options: [
              { id: "a", label: "Tomato, pepper, cucurbits, cowpea, and okra." },
              { id: "b", label: "Onion, cabbage, cauliflower, and radish only." },
              { id: "c", label: "Sweet potato, hyacinth bean, and winged bean only." },
              { id: "d", label: "All vegetables require the same photoperiod." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. The document identifies tomato, pepper, cucurbits, cowpea, and okra among the day-neutral crops.",
              incorrect: "Day-neutral examples include tomato, pepper, cucurbits, cowpea, okra, French bean, and amaranth; long-day and short-day crops have different flowering responses."
            }
          },
          {
            id: "cf-2",
            prompt: "What is the most likely crop-stage consequence of inadequate water at flowering?",
            options: [
              { id: "a", label: "Flowers are more likely to abort." },
              { id: "b", label: "Germination is activated more quickly." },
              { id: "c", label: "Fruit cells are filled more completely at harvest." },
              { id: "d", label: "The plant always develops deeper roots without yield effects." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Water shortage during flowering can cause flowers to abort and reduce later fruit set.",
              incorrect: "The document links limited water at flowering with flower abortion; plan water supply by crop stage to protect yield formation."
            }
          },
          {
            id: "cf-3",
            prompt: "Which combination best describes the risk of very high relative humidity in a vegetable crop?",
            options: [
              { id: "a", label: "Reduced nutrient uptake and increased fungal disease risk." },
              { id: "b", label: "Guaranteed resistance to leaf diseases and better nutrient uptake." },
              { id: "c", label: "No relationship with crop health or disease conditions." },
              { id: "d", label: "Only improved pollination with no other implications." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Very high humidity can reduce nutrient uptake and favour fungal disease conditions.",
              incorrect: "High humidity requires crop-health attention because it can reduce nutrient uptake and increase fungal disease risk."
            }
          },
          {
            id: "cf-4",
            prompt: "Which field action is an appropriate response to damaging wind exposure?",
            options: [
              { id: "a", label: "Use windbreaks, support crops with trellises and tying, and use mulch or cover crops to trap soil particles." },
              { id: "b", label: "Remove all supports so wind can bend the plants freely." },
              { id: "c", label: "Align every field layout directly against the prevailing wind where possible." },
              { id: "d", label: "Assume wind only affects pollination and cannot damage plants." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Windbreaks, crop support, ground cover, and thoughtful field orientation can reduce wind stress while retaining the benefits of moderate air movement.",
              incorrect: "Strong wind can cause physical damage, flower or fruit loss, and excessive transpiration; reduce exposure with windbreaks, support, ground cover, and suitable orientation."
            }
          }
        ]
      }
    },
    {
      id: "topographic-factors-affecting-crop-yield",
      index: 9,
      title: "Topographic factors and crop yield",
      eyebrow: "Module 09",
      description: "Read elevation, slope, landform, exposure, and farm-site features to reduce erosion and water risks and improve crop placement decisions.",
      lessons: [
        {
          id: "read-elevation-and-landform",
          title: "Read elevation and landform",
          duration: "24 min",
          kicker: "The shape and height of the land",
          summary: "Identify natural and man-made topographic features, distinguish lowland, mid-elevation, and highland production areas, and relate elevation to crop and variety fit.",
          outcomes: [
            "Define topography as the shape and slope of land and identify relevant natural and man-made features.",
            "Classify a production site by lowland, mid-elevation, or highland context.",
            "Use elevation and temperature relationships to select crops and varieties suited to the field."
          ],
          sections: [
            {
              heading: "Describe the land before prescribing a crop",
              body: "Topography means the shape of the land and the extent to which it slopes. Some land has a gentle slope and some a steep slope; steep slopes tend to be more severely affected by soil erosion. Vegetable crops may be planted in mountains, hills, valleys, plains, or low-lying areas, and their performance is affected by water infiltration, runoff, erosion, elevation, slope, and exposure to sun. Start the field description by locating both natural features\u2014mountains, hills, valleys, and plains\u2014and man-made features such as roads, dams, and common irrigation facilities.",
              callout: "A topographic description becomes useful only when it changes the crop, layout, water, erosion, or site-management decision."
            },
            {
              heading: "Use elevation to test crop and variety fit",
              body: "Elevation is commonly recorded as metres above sea level. Low elevation areas include valleys and plains; medium elevation areas include hills; and high elevation areas include mountains. The source highlights that roughly 70% of vegetables are lowland adapted and that highland cultivars of crops such as capsicum pepper may not perform well in lowland conditions, and vice versa. Locate the elevation of the place and each farm field using a mapping website or other reliable source, then compare it with planned crops and available varieties."
            },
            {
              heading: "Link elevation with temperature and observation",
              body: "Elevation changes the temperature environment experienced by the crop. Rather than assuming that a crop name guarantees adaptation, use elevation together with local temperature, season, and variety information. Record multiple fields separately when they differ in elevation, landform, or exposure. This provides a transparent basis for choosing a suitable demo-farm crop, assessing why a variety may be underperforming, and returning to the crop-and-variety selection process when the site evidence does not fit the original plan."
            }
          ]
        },
        {
          id: "map-slope-water-and-farm-risk",
          title: "Map slope, water, and farm risk",
          duration: "29 min",
          kicker: "Use the terrain as evidence",
          summary: "Use slope, water movement, exposure, and a field sketch to choose bed orientation, control erosion and runoff, and identify site-specific climate and access risks.",
          outcomes: [
            "Explain how slope influences infiltration, runoff, soil erosion, moisture distribution, and crop placement.",
            "Select practical erosion and runoff controls for hilly or sloping vegetable fields.",
            "Create a topographic farm sketch that combines elevation, slope, water, access, orientation, and local climate-risk information."
          ],
          sections: [
            {
              heading: "Question easy assumptions about lower slopes",
              body: "It may appear easy to plant vegetables in the lower portion of a slope because water is available, but this requires careful observation. Topography affects infiltration, runoff, soil erosion, and moisture distribution. Compare different positions on a slope for water abundance, fertility, and likely yield rather than assuming one position is automatically better. Consider both immediate water availability and the risks of runoff, sediment movement, waterlogging, or loss of topsoil.",
              callout: "On a slope, ask where water comes from, where it goes, what it carries, and how those flows change the root-zone conditions for the crop."
            },
            {
              heading: "Lay out beds to control runoff and erosion",
              body: "Hilly or sloping fields require an intentional bed layout. Use contouring and other runoff-control methods to slow water movement, reduce soil loss, and protect the field\u2019s productive soil. The appropriate arrangement depends on the measured slope, the direction of water flow, access, water sources, and the crop\u2019s sensitivity to drainage conditions. Treat bed orientation and water-control measures as part of the production plan, not as an afterthought once erosion is visible."
            },
            {
              heading: "Make a map that supports decisions",
              body: "Use mapping and field observation to create a practical topographic sketch of the farm. Locate the site, map the farm area, record elevation, show roads, water sources, and houses, indicate slope, and mark east, west, north, and south. Add climate information such as temperature, sunlight hours, rainfall, droughts, floods, and the main strong-wind direction. Identify flood-prone areas on the sketch. The completed map helps farmers and advisors integrate topographic features with climatic and other yield factors when selecting a site, crop, layout, and risk-management plan."
            }
          ]
        }
      ],
      assessment: {
        id: "topographic-factors-affecting-crop-yield-check",
        title: "Topographic factors and crop yield check",
        description: "Apply elevation, slope, landform, and mapping concepts to crop-placement and soil-and-water risk decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "tf-1",
            prompt: "What does topography most directly describe in a farm-planning context?",
            options: [
              { id: "a", label: "The shape of the land, including its slope and related landscape features." },
              { id: "b", label: "Only the seed packet selected for the crop." },
              { id: "c", label: "Only the price received for harvested produce." },
              { id: "d", label: "The crop\u2019s fertiliser analysis without considering the field." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Topography is the shape of the land, including slope, elevation, landform, and the features that influence water and erosion processes.",
              incorrect: "Topography concerns the shape of the land and its slope, elevation, landforms, and related effects on water, erosion, and crop placement."
            }
          },
          {
            id: "tf-2",
            prompt: "Why should an advisor verify a field\u2019s elevation before recommending a crop variety?",
            options: [
              { id: "a", label: "Because lowland, mid-elevation, and highland environments differ, and a variety adapted to one may perform poorly in another." },
              { id: "b", label: "Because all vegetable varieties have identical elevation requirements." },
              { id: "c", label: "Because elevation changes seed cost but not crop performance." },
              { id: "d", label: "Because only roads and dams determine variety adaptation." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Elevation is linked to the temperature environment and crop adaptation; verify the site before choosing a lowland, mid-elevation, or highland variety.",
              incorrect: "Elevation affects the crop environment. A variety that fits a highland field may not perform well in a lowland field, and vice versa."
            }
          },
          {
            id: "tf-3",
            prompt: "What is a key purpose of contouring or similar layout control on a sloping vegetable field?",
            options: [
              { id: "a", label: "To slow runoff, reduce erosion, and protect productive soil." },
              { id: "b", label: "To make water move down the slope as quickly as possible." },
              { id: "c", label: "To remove the need to observe soil or water movement." },
              { id: "d", label: "To ensure all field positions receive identical moisture conditions." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. Contour-oriented management helps reduce the speed of runoff, limit soil loss, and protect the field\u2019s productive root-zone conditions.",
              incorrect: "Runoff-control practices such as contouring are used to slow water movement, reduce erosion, and protect the productive soil resource."
            }
          },
          {
            id: "tf-4",
            prompt: "Which information set should a practical topographic farm sketch include?",
            options: [
              { id: "a", label: "Farm area, elevation, slope, roads, water sources, houses, cardinal direction, flood-prone areas, and key climate information." },
              { id: "b", label: "Only the crop name and expected farm-gate price." },
              { id: "c", label: "Only a single elevation number, without field features or orientation." },
              { id: "d", label: "Only the date on which the map was drawn." }
            ],
            correctOptionId: "a",
            feedback: {
              correct: "Correct. A decision-ready farm sketch combines the terrain with access, water, orientation, flood exposure, and local climate information.",
              incorrect: "A useful topographic sketch includes elevation, slope, access and water features, orientation, and local climate risks so it can guide real field decisions."
            }
          }
        ]
      }
    },
    {
      id: "edaphic-soil-factors-affecting-crop-yield",
      index: 10,
      title: "Edaphic soil factors and crop yield",
      eyebrow: "Module 10",
      description: "Assess physical, chemical, and biological soil properties with the farmer to interpret root-zone limits and choose evidence-led improvement actions.",
      lessons: [
        {
          id: "assess-physical-soil-properties",
          title: "Assess physical soil properties",
          duration: "30 min",
          kicker: "Structure, texture, and colour",
          summary: "Examine structure, texture, and colour in the field to interpret water, air, root growth, nutrient retention, and drainage conditions.",
          outcomes: [
            "Describe soil physical properties and relate structure, texture, and colour to crop performance.",
            "Conduct a field visual soil assessment when the soil is suitably moist.",
            "Use field observations to distinguish likely infiltration, drainage, erosion, and rooting constraints."
          ],
          sections: [
            {
              heading: "Think in three soil-property lenses",
              body: "Edaphic means related to or caused by soil conditions without reference to climate. Soil quality has three connected dimensions: physical properties that can be seen, felt, or measured; chemical processes that affect nutrient availability and salinity; and biological activity that reflects the soil\u2019s capacity to support life. The physical lens includes structure, texture, and colour, all of which influence infiltration, erosion, nutrient cycling, biological activity, roots, and water movement.",
              callout: "Whenever you see soil, assess physical, chemical, and biological properties together rather than turning one observation into a complete diagnosis."
            },
            {
              heading: "Read structure, texture, and colour as field evidence",
              body: "Soil structure is the physical arrangement of particles, air, organic matter, solids, and water. Granular and aggregated structures generally have high permeability; blocky and columnar or prismatic structures have moderate permeability; platy and massive structures have lower permeability. Structure influences aeration, moisture, nutrient availability, biological activity, and root growth. Texture is the proportion of sand, silt, and clay. Sand has high aeration and drainage but lower water, nutrient, and organic-matter holding; clay has lower aeration and drainage but higher holding capacity and lower erosion susceptibility. Soil colour is influenced by organic matter, minerals, and drainage: black-brown often indicates good water relation and higher organic matter, yellow-red higher iron oxide and well-drained conditions, white-light grey leached nutrients, and bluish-grey poor drainage."
            },
            {
              heading: "Conduct a careful field assessment with the farmer",
              body: "Assess physical soil when it is moist, not too dry and not too wet. For a visual soil assessment, make a 50 \xD7 50 cm pit to inspect the profile, take a 25 \xD7 25 cm cone from the top layer, place it on a flat surface, break it apart, and examine it. For texture, work a moist handful of soil, observe how it feels and sounds, push out a ribbon, and use a ribbon chart; laboratory particle-size analysis can confirm field impressions. Take photographs, write observations, and involve the farmer in identifying water movement, roots, texture, colour, and likely constraints."
            }
          ]
        },
        {
          id: "interpret-chemical-and-biological-soil-health",
          title: "Interpret chemical and biological soil health",
          duration: "31 min",
          kicker: "Nutrients, pH, capacity, and life",
          summary: "Interpret nutrient availability, pH, cation exchange capacity, organic matter, and soil life before proposing a soil-management response.",
          outcomes: [
            "Explain how pH and cation exchange capacity influence nutrient availability and soil buffering.",
            "Connect organic matter and soil organisms with structure stability, nutrient cycling, and crop-supporting life.",
            "Produce a balanced soil assessment report with the farmer before recommending treatment."
          ],
          sections: [
            {
              heading: "Use chemical evidence to explain nutrient availability",
              body: "Chemical soil properties include nutrients, pH, and cation exchange capacity (CEC). Soil nutrients are supplied through soil air, water, particles, and organic matter and include macro-nutrients such as phosphorus, potassium, calcium, magnesium, and sulfur as well as micro-nutrients. Soil pH measures acidity and alkalinity and influences nutrient uptake. The source identifies ranges from extremely acid below 4.5 through neutral 6.6\u20137.3 to very strongly alkaline above 9.1. Where an evidence-led treatment is appropriate, lime can be used to move extremely acidic soils toward slightly acidic conditions, while sulfur-based fertiliser can help adjust very strongly alkaline conditions toward mildly alkaline conditions.",
              callout: "A pH number is not a treatment instruction by itself: relate it to crop requirements, nutrient uptake, the full soil assessment, and farmer goals."
            },
            {
              heading: "Use CEC and organic matter to understand holding capacity",
              body: "CEC measures a soil\u2019s ability to hold positively charged ions or nutrients. It indicates nutrient-holding capacity, acts as a buffer against soil acidity, and is influenced by organic matter and structure stability. Instead of treating CEC as an isolated laboratory term, interpret it alongside texture, organic matter, pH, crop demand, and the practical options available to the farmer. Increasing or protecting organic matter can support structure stability and the soil\u2019s capacity to retain and cycle nutrients."
            },
            {
              heading: "Recognise the living soil",
              body: "Soil biological properties include organisms such as earthworms, nematodes, protozoa, fungi, bacteria, and arthropods; organic matter; nitrogen fixation; and carbon cycling. Soil organisms affect physical properties and processes, carbon and energy flows, and nutrient cycling. A good assessment records visible soil life and organic matter alongside the physical and chemical observations. Engage the farmer in the assessment, explain what each observation can and cannot show, and use the combined evidence to set a realistic next check or management action."
            }
          ]
        }
      ],
      assessment: {
        id: "edaphic-soil-factors-affecting-crop-yield-check",
        title: "Edaphic soil factors and crop yield check",
        description: "Apply physical, chemical, and biological soil evidence to diagnose root-zone constraints and plan an appropriate next action.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "sf-1",
            prompt: "Which three dimensions should a crop advisor consider when assessing soil as an edaphic factor?",
            options: [
              { id: "a", label: "Physical, chemical, and biological properties." },
              { id: "b", label: "Only soil colour, seed price, and market demand." },
              { id: "c", label: "Only rainfall, temperature, and wind direction." },
              { id: "d", label: "Only crop variety, field road, and household size." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. A complete edaphic assessment connects physical, chemical, and biological soil properties.", incorrect: "Soil quality should be assessed through physical, chemical, and biological properties, not from a single indicator." }
          },
          {
            id: "sf-2",
            prompt: "When is the most appropriate time to conduct a visual field assessment of soil physical properties?",
            options: [
              { id: "a", label: "When the soil is moist, but neither too dry nor too wet." },
              { id: "b", label: "Only when the soil is completely waterlogged." },
              { id: "c", label: "Only when the soil is baked dry and cannot be broken." },
              { id: "d", label: "Only after fertiliser has been spread across the field." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Suitable moisture allows meaningful observation of soil structure and handling characteristics.", incorrect: "The source recommends a visual physical assessment when soil is moist\u2014not too dry and not too wet." }
          },
          {
            id: "sf-3",
            prompt: "What does cation exchange capacity (CEC) indicate?",
            options: [
              { id: "a", label: "The soil\u2019s ability to hold positively charged nutrients and buffer acidity." },
              { id: "b", label: "The number of hours of sunlight received by the crop." },
              { id: "c", label: "The maximum wind speed a field can tolerate." },
              { id: "d", label: "The crop\u2019s market price at harvest." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. CEC is a nutrient-holding and acidity-buffering capacity that should be interpreted alongside texture and organic matter.", incorrect: "CEC describes the soil\u2019s capacity to hold positively charged nutrients and help buffer soil acidity." }
          },
          {
            id: "sf-4",
            prompt: "Which observation is most consistent with a bluish-grey soil colour in the source\u2019s basic field guide?",
            options: [
              { id: "a", label: "Poor drainage conditions that warrant further root-zone and water-movement assessment." },
              { id: "b", label: "Guaranteed high nutrient availability without further checks." },
              { id: "c", label: "A field that needs no physical assessment." },
              { id: "d", label: "A direct proof that the crop variety is unsuitable." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Bluish-grey colour is associated with poor drainage in the source\u2019s basic guide and should trigger further field assessment.", incorrect: "Bluish-grey soil is associated with poor drainage; investigate water movement, roots, structure, and management context before acting." }
          }
        ]
      }
    },
    {
      id: "soil-degradation-and-management",
      index: 11,
      title: "Soil degradation and management",
      eyebrow: "Module 11",
      description: "Identify erosion, nutrient depletion, acidification, salinization, compaction, and pollution, then match risk-reduction strategies to protect soil as a productive resource.",
      lessons: [
        {
          id: "recognise-soil-degradation-risks",
          title: "Recognise soil degradation risks",
          duration: "29 min",
          kicker: "Read the signals of decline",
          summary: "Identify major forms of soil degradation, their likely causes, and the field evidence that should trigger a management discussion with the farmer.",
          outcomes: [
            "Identify erosion, nutrient depletion, acidification, salinization, compaction, and chemical pollution as soil-management issues.",
            "Explain the main causes and crop consequences of soil erosion, nutrient depletion, and acidification.",
            "Recognise why soil protection is a fertility, crop-yield, and food-quality decision."
          ],
          sections: [
            {
              heading: "Set the objective before choosing a treatment",
              body: "Soil management aims to restore fertility, maintain fertility, and reduce soil degradation. The source identifies six recurring issues: erosion, nutrient depletion, acidification, salinization, compaction, and chemical pollution. Begin by identifying the degradation process and the local driver rather than assuming every poor crop response is a simple fertiliser shortage. Discuss the evidence with the farmer, including field history, cropping intensity, vegetation cover, water movement, and visible soil condition.",
              callout: "An effective recommendation names the degradation process, the likely driver, the evidence to verify, and a realistic risk-reduction action."
            },
            {
              heading: "Connect erosion and nutrient depletion to field management",
              body: "Soil erosion is the removal of topsoil through water, wind, and tillage. Eroded soils commonly have low nutrient content, fewer soil organisms, poor water infiltration, poor physical structure, and low organic matter. Wind erosion is severe in dry lands and bare soil; water and tillage erosion are especially serious on hillslopes, mountains, bare soil, and intensively cultivated areas. Nutrient depletion can be driven by erosion, leaching, intensified cropping without nutrient replacement, and vegetation removal. It can reduce the nutritive quality of vegetables as well as crop growth and yield."
            },
            {
              heading: "Understand acidification, salinity, and hidden pollution risks",
              body: "Soil acidification is the build-up of hydrogen ions that lowers pH. Heavy use of ammonium-based fertilisers, especially where nitrogen is leached, can contribute; rainfall, acid-sulphate soils, acid deposition, deforestation, and crop removal can also play a role. Salinization describes salt-affected soils that restrict plant growth. Soil pollution is the presence of higher-than-normal chemical concentrations and can be difficult to see without testing; sources include agrochemicals, waste, plastic mulch, machinery, manure, industries, mines, settlements, and water-treatment plants. Treat these as evidence-led management questions, not visual guesses alone."
            }
          ]
        },
        {
          id: "build-a-soil-protection-plan",
          title: "Build a soil-protection plan",
          duration: "32 min",
          kicker: "Reduce risk and conserve soil",
          summary: "Select practical soil-conservation strategies for erosion, nutrient loss, acidity, salinity, compaction, and pollution with the farmer\u2019s field layout and resources in mind.",
          outcomes: [
            "Match erosion and nutrient-depletion risks with appropriate cover, layout, organic-matter, and rotation practices.",
            "Select management options for acidic, saline, compacted, and chemically polluted soils.",
            "Present two or three practical soil-risk reduction strategies appropriate to a farmer\u2019s needs."
          ],
          sections: [
            {
              heading: "Protect the surface and slow water movement",
              body: "For erosion and nutrient depletion, the source recommends maintaining cover crops and intercrops, limiting tillage, using contour farming or terraces on slopes, developing good layouts and raised beds, mulching, diversifying crop rotations to increase residues, planting strip crops, using windbreaks, adding organic matter, green manuring, fallowing where appropriate, and adequate fertilisation. Select the combination that addresses the actual driver\u2014bare soil, poor aggregation, compacted layers, poor layout, vegetation removal, or intense cropping\u2014rather than applying every practice at once.",
              callout: "Keep soil covered, build organic matter, and design the crop layout around water movement; these are recurring foundations across multiple degradation risks."
            },
            {
              heading: "Adapt management to acidity, salinity, and compaction",
              body: "Acid-soil management may include liming, regulating ammonium-based fertiliser use, increasing ground cover, recycling crop residues, and adding organic matter. For saline soils, use salt-tolerant varieties, sound irrigation practices, improved drainage, vegetation cover, integrated soil-fertility management with organic fertilisers, raised beds, and mulching. Compaction is a reduction in pore space when particles are pressed together; working wet soil, repeated tillage at the same depth, heavy machinery, trampling, poor layout, and low organic matter can contribute. Reduce traffic and tillage in wet soils, use raised beds and paths, mulch, add residues and manure, diversify crops, use conservation tillage and cover crops, and avoid unnecessary heavy machinery."
            },
            {
              heading: "Prevent pollution through tested, integrated practice",
              body: "Because pollution can be a hidden danger, test soil when chemical contamination is plausible. Use integrated soil-fertility management and integrated pest management, apply properly decomposed manure, dispose of chemical containers and waste correctly, compost organic waste to minimise pathogens and support nutrient cycling, select crops based on soil analysis, and use plant barriers, cover crops, and organic mulch where appropriate. A good farmer-facing protection plan should name two or three feasible actions, state the reason for each, and describe what field evidence will show whether risk is falling."
            }
          ]
        }
      ],
      assessment: {
        id: "soil-degradation-and-management-check",
        title: "Soil degradation and management check",
        description: "Apply evidence-led soil-conservation and remediation decisions to erosion, nutrient loss, acidity, salinity, compaction, and pollution risks.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "sd-1",
            prompt: "How does the source define soil erosion?",
            options: [
              { id: "a", label: "Removal of topsoil from the land surface through water, wind, and tillage." },
              { id: "b", label: "Any addition of organic matter to a field." },
              { id: "c", label: "The natural increase of pore space in a healthy soil." },
              { id: "d", label: "Only a decline in crop market price." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Erosion removes topsoil through water, wind, and tillage and weakens several soil functions.", incorrect: "The source describes erosion as removal of topsoil by water, wind, and tillage." }
          },
          {
            id: "sd-2",
            prompt: "Which combination is most appropriate for reducing erosion on a sloping vegetable field?",
            options: [
              { id: "a", label: "Maintain cover, use contouring or terraces, mulch, improve layout, and reduce unnecessary tillage." },
              { id: "b", label: "Leave the soil bare and increase repeated tillage at the same depth." },
              { id: "c", label: "Remove crop residues and direct runoff down the steepest slope." },
              { id: "d", label: "Rely only on a single fertiliser application." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Ground cover, contouring, mulch, sound layout, and reduced tillage help slow water and protect soil.", incorrect: "Erosion control combines cover, water-flow control, sound layout, organic matter, and reduced disturbance." }
          },
          {
            id: "sd-3",
            prompt: "Which management response is suitable for a saline vegetable-production field?",
            options: [
              { id: "a", label: "Improve drainage and irrigation practice, maintain cover, consider salt-tolerant varieties, and use raised beds or mulching where suitable." },
              { id: "b", label: "Apply heavy machinery on wet soil to increase pore pressure." },
              { id: "c", label: "Remove all vegetation and stop monitoring water management." },
              { id: "d", label: "Assume salinity can be diagnosed only from crop price." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Saline-soil management uses variety fit, irrigation and drainage improvement, cover, integrated fertility management, raised beds, and mulch.", incorrect: "Use an integrated saline-soil plan focused on water management, drainage, cover, suitable varieties, and practical field protection." }
          },
          {
            id: "sd-4",
            prompt: "What is an appropriate first response where soil pollution is suspected?",
            options: [
              { id: "a", label: "Test the soil and review possible contamination sources before selecting integrated management and disposal actions." },
              { id: "b", label: "Assume the issue is visible and add more chemical inputs immediately." },
              { id: "c", label: "Ignore chemical containers and waste because soil pollution is harmless." },
              { id: "d", label: "Diagnose pollution only from plant height without testing or history." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Pollution can be hidden; testing and source review should guide integrated soil and waste-management actions.", incorrect: "Suspected pollution requires testing, source review, and evidence-led integrated management rather than visual guesswork." }
          }
        ]
      }
    },
    {
      id: "nutrients-required-in-plant-nutrition",
      index: 12,
      title: "Nutrients required in plant nutrition",
      eyebrow: "Module 12",
      description: "Distinguish plant nutrition from fertilisation, classify essential nutrients, and use nutrient source, mobility, and function evidence to support balanced crop nutrition.",
      lessons: [
        {
          id: "map-essential-nutrients-and-sources",
          title: "Map essential nutrients and sources",
          duration: "28 min",
          kicker: "What plants need and where it comes from",
          summary: "Distinguish plant nutrition from fertilisation, identify essential elements, and classify macro- and micronutrients by plant need and source.",
          outcomes: [
            "Explain the difference between plant nutrition and plant fertilisation.",
            "Classify essential nutrients into structural elements, macronutrients, and micronutrients.",
            "Use soil-test evidence to identify nutrient availability, imbalance, and likely limiting factors before recommending inputs."
          ],
          sections: [
            {
              heading: "Separate plant nutrition from fertilisation",
              body: "Plant nutrition concerns the nutrients or elements a plant needs and their functions. Plant fertilisation is the application or addition of these nutrients to soil for plants. Nutrients originate from the physical environment: air, soil, water, and light indirectly through photosynthesis. A nutrient is considered essential when its absence prevents the plant from completing its seed-to-seed life cycle. Do not begin with a product; begin with the crop need, nutrient source, soil condition, and evidence of whether a nutrient is truly limiting.",
              callout: "A fertiliser recommendation is only one possible response within a broader plant-nutrition decision based on nutrient need, source, availability, and crop stage."
            },
            {
              heading: "Classify nutrients by plant requirement",
              body: "Structural elements from the air are carbon, hydrogen, and oxygen. Macronutrients are needed in relatively large amounts and include nitrogen, phosphorus, potassium, calcium, magnesium, and sulfur. Micronutrients are needed in smaller amounts and include iron, chlorine, manganese, boron, zinc, copper, molybdenum, sodium, nickel, silicon, and cobalt. The source notes that cobalt and silicon are not essential to all plants but are required by some. Classification helps organise understanding; it does not mean micronutrients are unimportant or that a larger application is always beneficial."
            },
            {
              heading: "Use soil evidence before selecting a source",
              body: "A soil test from a representative field can identify available nutrients, reveal very low nutrients that create a limiting factor, and flag very high levels. Organic sources such as compost and farmyard manure may supply trace elements and also condition soil, but their composition can be uncertain, volumes may be high, release is slow, and poorly managed sources may carry pathogens or weed seeds. Inorganic sources such as urea, DAP, and MOP are concentrated, known-content, and fast acting, but can be costly, do not feed soil organisms directly, and carry leaching or volatilisation risks. Select a source and dose only after linking the test, crop need, field history, and management capacity."
            }
          ]
        },
        {
          id: "translate-nutrient-roles-into-field-decisions",
          title: "Translate nutrient roles into field decisions",
          duration: "33 min",
          kicker: "Availability, mobility, and function",
          summary: "Use nutrient mobility, availability, and plant function to interpret symptoms carefully and plan balanced, accessible crop nutrition.",
          outcomes: [
            "Distinguish mobile from immobile nutrient behaviour and the leaf position where deficiency signs first appear.",
            "Relate major nutrient functions to plant growth, yield, quality, and resilience.",
            "Explain why nutrients must be soluble, balanced, and accessible to roots for optimum growth."
          ],
          sections: [
            {
              heading: "Read mobility before interpreting a symptom",
              body: "Mobile nutrients move to new growth, so deficiency is often evident first in older leaves. The source lists nitrogen, sulfur, phosphorus, chlorine, potassium, nickel, and magnesium as mobile in plants. Immobile nutrients do not move to new growth, so deficiency signs first show in new leaves; examples include boron, calcium, copper, iron, manganese, zinc, molybdenum, and cobalt. Nutrients also differ in their movement through soil: some move with mass flow while relatively immobile forms rely more on diffusion and near-root placement. Use this information as one diagnostic clue, not as a substitute for field, soil, root, and management evidence.",
              callout: "Symptom position helps frame a question; it does not confirm a nutrient diagnosis without considering root access, moisture, pH, and other field conditions."
            },
            {
              heading: "Connect nutrient function with crop performance",
              body: "Nitrogen supports photosynthesis, rapid growth, leaf size and quality, and crop maturity. Phosphorus supports strong roots, early seedling growth, fruit development and ripening, seed formation, and disease resistance. Potassium supports seed and fruit quality, turgor, reduced water loss and wilting, drought tolerance, and disease resistance. Calcium supports new growing points and root tips, fruit set, and uptake regulation; magnesium is a key chlorophyll element and enzyme component; sulfur is part of amino acids, enzymes, vitamins, nodulation, seed production, and chlorophyll formation. Micronutrients also have precise roles, such as iron in chlorophyll-related processes, boron in root and pollen-tube elongation, zinc in growth hormones and enzymes, manganese in metabolic activity, and copper in fruit quality and cell-wall strength."
            },
            {
              heading: "Make nutrients available, balanced, and accessible",
              body: "For optimum growth, nutrients need to be available as solutes in soil water, present in adequate and balanced amounts, and accessible to the root system. Nutrients contribute to plant parts, photosynthesis, sugar transport, and water-balance regulation. Match crop demand with the nutrient uptake pattern across the crop cycle, but avoid assuming that every symptom requires a single nutrient input. Check root-zone moisture, pH, compaction, soil test results, recent fertiliser practice, and the crop\u2019s current growth stage before deciding whether the next action is a source change, placement adjustment, balanced nutrition plan, or further evidence gathering."
            }
          ]
        }
      ],
      assessment: {
        id: "nutrients-required-in-plant-nutrition-check",
        title: "Plant nutrition essentials check",
        description: "Apply essential-nutrient classification, source, mobility, and function concepts to balanced crop-nutrition decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "pn-1",
            prompt: "Which statement correctly distinguishes plant nutrition from plant fertilisation?",
            options: [
              { id: "a", label: "Nutrition concerns nutrients plants need and their functions; fertilisation is the application or addition of nutrients to soil." },
              { id: "b", label: "Nutrition and fertilisation always mean exactly the same action." },
              { id: "c", label: "Fertilisation means identifying nutrients from air only." },
              { id: "d", label: "Nutrition applies only after the crop is harvested." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Plant nutrition is broader than fertiliser use; it includes nutrient need, source, function, availability, and root access.", incorrect: "Plant nutrition addresses what nutrients plants need and how they function, while fertilisation is the addition of nutrients to soil." }
          },
          {
            id: "pn-2",
            prompt: "Which set contains the six macronutrients highlighted in the source objective?",
            options: [
              { id: "a", label: "Nitrogen, phosphorus, potassium, calcium, magnesium, and sulfur." },
              { id: "b", label: "Iron, boron, zinc, copper, manganese, and molybdenum." },
              { id: "c", label: "Carbon, hydrogen, oxygen, chlorine, nickel, and cobalt." },
              { id: "d", label: "Nitrogen, iron, zinc, boron, copper, and chlorine only." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Nitrogen, phosphorus, potassium, calcium, magnesium, and sulfur are the six macronutrients in the module objective.", incorrect: "The six macronutrients are nitrogen, phosphorus, potassium, calcium, magnesium, and sulfur." }
          },
          {
            id: "pn-3",
            prompt: "Where is a deficiency of a mobile nutrient most likely to appear first?",
            options: [
              { id: "a", label: "Older leaves, because the nutrient can move to support new growth." },
              { id: "b", label: "Only in flowers, regardless of crop stage." },
              { id: "c", label: "Only in roots, with no leaf evidence." },
              { id: "d", label: "New leaves, because mobile nutrients cannot move." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Mobile nutrients can move to newer growth, so deficiency signs commonly appear first in older leaves.", incorrect: "Mobile nutrient deficiencies commonly appear in older leaves; immobile nutrient deficiencies tend to appear in new growth." }
          },
          {
            id: "pn-4",
            prompt: "Which nutrient role best matches potassium in the source material?",
            options: [
              { id: "a", label: "Maintaining turgor, reducing water loss and wilting, supporting fruit and seed quality, and increasing disease resistance." },
              { id: "b", label: "Only producing new root tips and no role in water balance." },
              { id: "c", label: "Only helping pollen-tube elongation under stress." },
              { id: "d", label: "Only converting nitrate to ammonium in legume nodules." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Potassium supports quality, water balance, drought tolerance, and disease resistance.", incorrect: "Potassium supports fruit and seed quality, turgor, reduced water loss, drought tolerance, and disease resistance." }
          }
        ]
      }
    },
    {
      id: "nutrient-management",
      index: 13,
      title: "Nutrient management",
      eyebrow: "Module 13",
      description: "Diagnose nutrient-risk patterns carefully and build integrated nutrient-management plans that restore, maintain, and protect soil nutrient availability.",
      lessons: [
        {
          id: "diagnose-nutrient-imbalance-methodically",
          title: "Diagnose nutrient imbalance methodically",
          duration: "32 min",
          kicker: "From symptom to evidence question",
          summary: "Use leaf age, symptom pattern, nutrient mobility, soil context, and crop history to frame a nutrient diagnosis before recommending treatment.",
          outcomes: [
            "Explain why soil nutrient management is needed for growth, limited soil supply, crop removal, and nutrient loss.",
            "Use older-versus-younger leaf patterns to narrow plausible nutrient deficiency causes.",
            "Distinguish deficiency clues from excess-nitrogen signals and identify evidence that should be checked next."
          ],
          sections: [
            {
              heading: "Manage nutrients because the balance changes",
              body: "Nutrient management is needed because nutrients support plant growth, soil nutrient availability is limited, crops remove nutrients, and nutrients are depleted through processes such as leaching. Crop uptake differs by crop and yield level, while crop removal is the portion removed from the field in marketable product; unmarketable debris may remain and contribute through residue cycling. A useful starting principle is to account for what the crop needs and what the field loses or exports, rather than applying a standard dose without evidence.",
              callout: "Nutrient management is a cycle of knowing the soil, diagnosing the crop, supplying what is needed, and reducing avoidable losses."
            },
            {
              heading: "Use leaf position to narrow the diagnosis",
              body: "Start by asking where symptoms first appear: older or younger leaves. Older-leaf yellowing at the margin can indicate potassium deficiency; purpling at the tip or veins can indicate phosphorus deficiency; and whole-leaf chlorosis in older leaves can indicate nitrogen deficiency. Interveinal chlorosis or yellow-and-green patches in older leaves can indicate magnesium deficiency. Younger-leaf abnormalities may point toward immobile elements: calcium deficiency can show as blossom-end rot, interveinal blotches, scorched leaf edges, or distorted tips; iron deficiency can appear as interveinal chlorosis or a bleached appearance in younger leaves. Use the symptom guide to list possibilities, then test them against root conditions, moisture, pH, soil analysis, and field history."
            },
            {
              heading: "Keep diagnosis separate from a product decision",
              body: "A visual pattern is a clue, not a complete diagnosis. Excess nitrogen can also create crop-management problems, including delayed flowering and fruit development, displacement of other needed nutrients through antagonism, thick stems, and dark-green foliage. Confirm whether the pattern is tied to nutrient availability, uptake, soil moisture, root access, compaction, pH, salinity, disease, or management history. When working near a farmer\u2019s field, compare several sources and observations, record the symptom distribution and crop stage, and explain what evidence would change the recommendation."
            }
          ]
        },
        {
          id: "build-an-integrated-nutrient-management-plan",
          title: "Build an integrated nutrient-management plan",
          duration: "31 min",
          kicker: "Supply, retain, and recycle",
          summary: "Use soil testing, nutrient sources, loss pathways, soil health practices, and crop planning to build a practical integrated nutrient-management plan.",
          outcomes: [
            "Use soil nutrient and pH testing to establish nutrient status before fertilisation.",
            "Compare nutrient sources and identify pathways through which nutrients are supplied and lost.",
            "Select physical, chemical, and biological practices that reduce depletion and support nutrient availability."
          ],
          sections: [
            {
              heading: "Know the soil before fertilising",
              body: "The first step is to know the soil. Check nutrient status through a soil NPK test and check soil pH because it influences nutrient availability. Integrated nutrient management connects physical conditions such as compaction, structure, and water availability; chemical conditions such as nutrient availability; and biological conditions such as organic matter and soil life. Practices including fallowing where appropriate, green manuring, cover cropping, crop rotation, amendments, and organic or inorganic fertilisation should be selected as a package that fits the field problem and crop objective.",
              callout: "Fertilisation begins with evidence about soil nutrient status, pH, physical condition, water, and biological activity\u2014not with a product catalogue."
            },
            {
              heading: "Map supply sources and loss pathways",
              body: "Plant nutrients can come from soil reserves, mineral fertilisers, organic sources through nutrient cycling, atmospheric nitrogen through biological fixation, aerial deposition from wind and rain, and irrigation, flood, groundwater, or runoff sediment. Nutrients can be lost through crop removal, leaching, volatilisation, denitrification, soil erosion, and fixation. Nutrient movement in soil can involve mass flow, root interception, diffusion, transpiration-related flow, and leaching. Use this map to ask where the nutrient supply is coming from, whether the crop can access it, and which loss pathway is most likely in the specific field."
            },
            {
              heading: "Turn evidence into a practical management plan",
              body: "A technical-assistance plan should make a clear diagnosis, state the supporting evidence, identify the nutrient or soil process involved, and present actions that fit the farmer\u2019s resources. These may include balancing organic and inorganic sources, protecting soil cover, reducing erosion and leaching, adding organic matter, improving crop rotation, using green manures or cover crops, adjusting fertiliser timing or placement, and reviewing crop removal. Monitor the crop after the intervention and revise the plan when field evidence does not support the expected response."
            }
          ]
        }
      ],
      assessment: {
        id: "nutrient-management-check",
        title: "Nutrient management check",
        description: "Apply symptom-led diagnosis and integrated nutrient-management principles to crop and soil decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "nm-1",
            prompt: "Which is one of the four reasons the source gives for managing soil nutrients?",
            options: [
              { id: "a", label: "Crops remove nutrients and soil nutrients can be depleted through leaching." },
              { id: "b", label: "Nutrients in soil are always unlimited." },
              { id: "c", label: "Crop growth never depends on nutrient availability." },
              { id: "d", label: "Leaching permanently increases plant-accessible nutrients." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Crops remove nutrients, soil supply is limited, and losses such as leaching can reduce availability.", incorrect: "Nutrient management is needed because nutrient supply is limited, crops remove nutrients, and losses such as leaching occur." }
          },
          {
            id: "nm-2",
            prompt: "A crop shows yellowing at the margins of older leaves. Which nutrient deficiency clue does the source highlight?",
            options: [
              { id: "a", label: "Potassium deficiency." },
              { id: "b", label: "Iron deficiency only in young leaves." },
              { id: "c", label: "Calcium deficiency at new growing points." },
              { id: "d", label: "A certain diagnosis of any single disease." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Marginal yellowing on older leaves is presented as a potassium-deficiency clue.", incorrect: "Older-leaf margin yellowing can indicate potassium deficiency, but should still be verified with broader field and soil evidence." }
          },
          {
            id: "nm-3",
            prompt: "Which symptom pattern is most consistent with calcium deficiency in the source\u2019s general guide?",
            options: [
              { id: "a", label: "Blossom-end rot and distorted or scorched young leaf tips." },
              { id: "b", label: "Whole-leaf chlorosis on older leaves only." },
              { id: "c", label: "Purpling of older leaves at veins only." },
              { id: "d", label: "Dark-green foliage and delayed flowering from over-supplied nitrogen." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Calcium is treated as immobile, and blossom-end rot plus abnormal young tissues are key clues in the guide.", incorrect: "Calcium deficiency is associated with younger-tissue problems such as blossom-end rot, distorted tips, interveinal blotches, and leaf-edge scorching." }
          },
          {
            id: "nm-4",
            prompt: "What is the most defensible first step before choosing a fertiliser programme?",
            options: [
              { id: "a", label: "Check soil nutrient status and pH, then relate results to crop need, soil condition, sources, and likely loss pathways." },
              { id: "b", label: "Apply the same product and rate to every field without soil evidence." },
              { id: "c", label: "Ignore organic matter and soil life because only mineral fertiliser matters." },
              { id: "d", label: "Diagnose nutrient status from crop price alone." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Integrated nutrient management starts by knowing soil nutrient status and pH, then selecting sources and practices that fit the field.", incorrect: "Begin with soil nutrient and pH evidence, then integrate crop need, source, soil health, and nutrient-loss risks into the plan." }
          }
        ]
      }
    },
    {
      id: "acid-soil-causes-and-management",
      index: 14,
      title: "Acid soil causes and management",
      eyebrow: "Module 14",
      description: "Explain how soils become acidic, measure soil pH carefully, and build evidence-led acid-soil management plans that include liming and complementary practices.",
      lessons: [
        {
          id: "diagnose-acid-soil-and-ph-risk",
          title: "Diagnose acid soil and pH risk",
          duration: "31 min",
          kicker: "Read the causes and consequences",
          summary: "Understand soil acidification, identify the causes and characteristics of acid soil, and use pH evidence to frame crop and nutrient-management decisions.",
          outcomes: [
            "Explain soil acidification as a build-up of hydrogen ions that lowers soil pH.",
            "Identify acidification causes, acid-soil characteristics, and nitrogen-fertiliser effects on soil pH.",
            "Explain why soil pH affects nutrient uptake and crop-management decisions."
          ],
          sections: [
            {
              heading: "Define soil acidification before prescribing treatment",
              body: "Soil acidification is the build-up of hydrogen ions that reduces soil pH. Ammonium-based fertilisers, including DAP, can contribute strongly to acidification, particularly when nitrogen is leached rather than taken up by plants. Aluminium also contributes to acidity, although the source focuses on hydrogen ions. Incorporating plant residues after cropping can help reduce acidification. Start by asking whether low pH is confirmed, what processes are driving it, and how the condition affects the crop and nutrient availability; do not assume every poor field response is caused by acidity.",
              callout: "Acid-soil management starts with a measured pH and a diagnosis of the processes driving acidification\u2014not with an automatic lime rate."
            },
            {
              heading: "Recognise the acid-soil context and its causes",
              body: "Acid soils are often highly weathered and leached, including ferralitic and latosol soils. The source identifies low pH, low CEC and low base saturation, manganese, iron, and aluminium toxicity, and phosphorus deficiency through fixation as important characteristics. In tropical acid soils, liming can carry a higher risk of poor structure and leaching, so management must fit soil type and condition. Causes include rainfall that leaches soluble nutrients such as calcium and magnesium and leaves aluminium in their place, drainage of acid-sulphate soils, deforestation and crop removal that deplete organic matter, acid deposition, and excessive ammonium-based fertiliser application."
            },
            {
              heading: "Link nitrogen form and pH with crop nutrition",
              body: "The form of nitrogen and its fate after application influence changes in soil pH. Ammonium-based fertilisers have greater potential to acidify soil; examples in the source include MAP, DAP, and sulfate of ammonia. Nitrate-based fertilisers have lower acidifying potential; examples include sodium nitrate, calcium nitrate, calcium ammonium nitrate, and potassium nitrate. Soil pH influences nutrient uptake, so pH should be interpreted alongside soil type, soil quality, nutrient status, crop stage, root condition, and the crop\u2019s likely pH range. Use pH to ask a better nutrient-availability question rather than treating it as an isolated number."
            }
          ]
        },
        {
          id: "measure-and-manage-acid-soil",
          title: "Measure and manage acid soil",
          duration: "34 min",
          kicker: "Confirm, correct, and monitor",
          summary: "Measure soil pH appropriately, select acid-soil management practices, and use liming materials and calculations responsibly with expert support.",
          outcomes: [
            "Describe how to collect a soil sample and confirm pH accurately.",
            "Select complementary acid-soil management strategies in addition to liming.",
            "Explain effective neutralising value and avoid overliming when planning lime use."
          ],
          sections: [
            {
              heading: "Measure pH with the right level of confidence",
              body: "Check soil pH because it relates to nutrient availability, and take measurements in moist soil while also considering soil type and quality. A simple field estimation can be useful for discussion: clear vegetation and debris, collect a sample to the crop\u2019s root depth, remove root debris, make a soil paste with water, and observe the response to baking soda or vinegar. The source stresses that this is only a quick estimate and does not provide a pH value. Confirm management decisions with a soil pH meter or soil laboratory for an accurate value.",
              callout: "Use a quick field test to stimulate observation; use a pH meter or laboratory result to support a rate or high-consequence management decision."
            },
            {
              heading: "Use liming as part of a broader acid-soil plan",
              body: "Acid-soil management may include liming, regulating ammonium-based fertiliser use, increasing ground cover through mulch or cover crops, recycling crop residues, adding organic matter, and using acid-tolerant varieties where available. Ground agricultural limestone is the most common liming material; limestone materials range from calcium carbonate to mixtures with calcium magnesium carbonate such as dolomitic limestone. Complementary management across land preparation, vegetative growth, and flowering helps reduce the processes that recreate acidity after an initial lime application."
            },
            {
              heading: "Calculate carefully and avoid overliming",
              body: "Liming must account for soil texture, CEC, pH result, and the material\u2019s effective neutralising value (ENV). Clay soils generally require more lime than sandy soils to change pH. The source gives a rule of thumb of one tonne per hectare of calcium carbonate during land preparation to raise pH by one unit, but recommends expert advice for the accurate amount. Higher ENV means less material is required: calcium carbonate is listed at 100%, dolomite at 95\u2013108%, calcium hydroxide at 120\u2013135%, and calcium oxide at 150\u2013175%. For a one-tonne-per-hectare recommendation using 95% ENV dolomite, the source calculation yields 1.05 tonnes per hectare. Avoid overliming because it can create alkalinity and additional correction cost."
            }
          ]
        }
      ],
      assessment: {
        id: "acid-soil-causes-and-management-check",
        title: "Acid soil causes and management check",
        description: "Apply acidification, pH measurement, liming, and complementary management concepts to practical soil decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "as-1",
            prompt: "What does the source identify as soil acidification?",
            options: [
              { id: "a", label: "A build-up of hydrogen ions that reduces soil pH." },
              { id: "b", label: "A rise in soil pH caused only by calcium." },
              { id: "c", label: "Any increase in soil organic matter." },
              { id: "d", label: "A nutrient-deficiency symptom that always appears in old leaves." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Soil acidification is described as the build-up of hydrogen ions that lowers soil pH.", incorrect: "The source defines acidification as hydrogen-ion build-up that reduces soil pH." }
          },
          {
            id: "as-2",
            prompt: "Which practice is most likely to contribute to soil acidification according to the source?",
            options: [
              { id: "a", label: "Excessive application of ammonium-based fertilisers, especially where nitrogen is leached." },
              { id: "b", label: "Returning crop residues to the soil." },
              { id: "c", label: "Maintaining ground cover with mulch or cover crops." },
              { id: "d", label: "Using soil-pH evidence before making a management decision." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Excessive ammonium-based fertiliser use is identified as a major acidification driver.", incorrect: "The source identifies excessive ammonium-based fertiliser use, rainfall leaching, acid-sulphate drainage, organic-matter depletion, and acid deposition as acidification drivers." }
          },
          {
            id: "as-3",
            prompt: "What is the most defensible way to use a simple vinegar or baking-soda soil test?",
            options: [
              { id: "a", label: "Use it as a quick estimate, then confirm pH with a meter or laboratory before making an accurate management decision." },
              { id: "b", label: "Use it to calculate an exact lime rate without any confirmation." },
              { id: "c", label: "Use it only on completely dry soil and ignore crop root depth." },
              { id: "d", label: "Treat no reaction as proof that all soil nutrients are sufficient." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The field test is only a quick estimation; a pH meter or laboratory should confirm the value for management.", incorrect: "The simple test can support observation but does not give an exact pH value or replace a meter or laboratory result." }
          },
          {
            id: "as-4",
            prompt: "A liming recommendation is 1 tonne per hectare of calcium carbonate equivalent. Using dolomite with an ENV of 95%, what actual amount does the source calculation give?",
            options: [
              { id: "a", label: "1.05 tonnes of dolomite per hectare." },
              { id: "b", label: "0.50 tonnes of dolomite per hectare." },
              { id: "c", label: "95 tonnes of dolomite per hectare." },
              { id: "d", label: "No calculation is needed because ENV never affects rate." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source example divides the recommendation by 95 and multiplies by 100, giving 1.05 tonnes per hectare.", incorrect: "Lower ENV means more material is needed. For a 1-tonne recommendation and 95% ENV dolomite, the source example gives 1.05 tonnes per hectare." }
          }
        ]
      }
    },
    {
      id: "how-to-promote-soil-health",
      index: 15,
      title: "How to promote soil health",
      eyebrow: "Module 15",
      description: "Treat soil as a living production system, assess physical, chemical, and biological conditions, and use practical management to build soil health and crop yield.",
      lessons: [
        {
          id: "test-the-living-soil-system",
          title: "Test the living soil system",
          duration: "30 min",
          kicker: "Assess physical, chemical, and biological health",
          summary: "Define soil health and combine physical, chemical, and biological tests to understand the field before choosing a soil-health strategy.",
          outcomes: [
            "Define soil health as an integrated physical, chemical, biological, and management-practice question.",
            "Describe practical physical, chemical, and biological soil-testing approaches.",
            "Use visual soil assessment and laboratory evidence to frame soil-health management decisions."
          ],
          sections: [
            {
              heading: "Treat soil as a living production system",
              body: "Soil health should be considered slowly and gradually because degradation often goes unnoticed. The source emphasises that soil is the basis for plant production, encourages advisors to feed the soil instead of feeding crops alone, and recommends letting the soil do work rather than overworking it. Soil health integrates physical, chemical, and biological components with management practices. The first step is testing: use evidence to understand the system before selecting a practice, rather than treating a single symptom or laboratory number as the entire field story.",
              callout: "A healthy-soil recommendation connects how soil looks and functions with chemistry, biology, crop demands, and the practices that sustain the system."
            },
            {
              heading: "Assess physical and chemical conditions",
              body: "Physical testing examines structure and texture because they affect water, air, and nutrient availability for crops. A field visual soil assessment can include making a 50-by-50 centimetre pit to inspect the profile, taking a 25-by-25 centimetre cone from the top layer, placing it on a flat surface, breaking it, and examining it. Chemical testing helps determine pH, CEC, organic-matter content, and nutrients that are available or deficient. Use soil chemical analysis or plant tissue analysis, supported by test kits or a laboratory, to make these measurements decision-ready."
            },
            {
              heading: "Include biological evidence in the assessment",
              body: "Biological testing looks for beneficial microorganisms and, where relevant, can include nematode and soil-pathogen analysis. Biology, organic matter, and physical structure interact: a soil that supports organisms, roots, aggregates, water movement, and nutrient cycling is more resilient than one assessed only by a fertiliser value. Pair physical visual assessment with chemical results and biological observations, then explain to the farmer how these components connect with soil function, crop response, and the choice of management practices."
            }
          ]
        },
        {
          id: "build-soil-health-with-living-practices",
          title: "Build soil health with living practices",
          duration: "35 min",
          kicker: "Cover, rotate, feed, and protect",
          summary: "Select complementary practices that protect soil, build organic matter, improve biology, and fit crop rotation, local soil conditions, and farmer resources.",
          outcomes: [
            "Select soil-health practices that reduce erosion, protect structure, and improve water and nutrient function.",
            "Explain the benefits of rotation, mulch, green manure, cover crops, mixed cropping, and organic matter.",
            "Adapt crop, seed, and field-practice choices to local soil conditions."
          ],
          sections: [
            {
              heading: "Reduce disturbance and rotate crops deliberately",
              body: "The source recommends minimal soil disturbance or tillage because it can protect soil from water and wind erosion, reduce long-term input, fuel, time, and labour costs, improve water infiltration, conserve moisture, and improve soil organic matter. Crop rotation breaks insect-pest and disease cycles, reduces nutrient depletion, maintains fertility, and can reduce dependence on chemical fertilisers. In a rotation discussion, distinguish nitrogen-fixing legume crops from heavy feeders and light feeders, record current practice, and agree a rotation that fits the farm\u2019s crops, season, market, and soil constraints.",
              callout: "A rotation plan is a deliberate sequence that manages nutrient demand, pests, diseases, residue, and soil cover over time."
            },
            {
              heading: "Keep soil covered and feed soil biology",
              body: "Mulch, green manure, and cover crops can improve biological, chemical, and physical soil properties. Organic mulch can limit weeds, provide habitat for soil biota, support pathogen suppression, add organic matter, improve fertility, conserve moisture, improve aeration and infiltration, and protect against erosion. Green manures add biomass and organic matter; legume root nodules can support nutrient availability and contribute to aggregation and water-holding capacity. Cover crops enhance soil quality by adding organic matter, suppressing weeds, supporting soil biota, improving aeration and infiltration, protecting against erosion, and reducing compaction. Mixed cropping can optimise nutrient uptake, control erosion, reduce disease and insect spread, and improve yield per unit area."
            },
            {
              heading: "Apply organic matter and protect the field system",
              body: "Organic matter includes living and decomposing plant and animal materials that ultimately contribute to humus. It helps bind soil aggregates, buffer pH change, promote nutrient availability, increase CEC, support beneficial microorganisms, and increase water-holding capacity. Sources include manure, bagasse, crop residues, coco coir, and tree residues. Incorporate crop residues rather than burning them to improve structure, fertility, and organic matter while reducing emissions. Complement this with erosion control, responsible pesticide use and IPM, the 4Rs of fertiliser use, and crops and quality seed adapted to local soil. For example, carrots need light, loose soils; heavy clay and stones can impair root formation and increase rot or forking risk."
            }
          ]
        }
      ],
      assessment: {
        id: "how-to-promote-soil-health-check",
        title: "Soil health promotion check",
        description: "Apply integrated soil-health assessment and living-practice principles to practical crop and field decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "sh-1",
            prompt: "Which three evidence areas does the source place at the centre of soil-health testing?",
            options: [
              { id: "a", label: "Physical, chemical, and biological assessment." },
              { id: "b", label: "Crop price, transport distance, and packaging only." },
              { id: "c", label: "Rainfall forecast, seed label, and market logo only." },
              { id: "d", label: "Fertiliser product, machinery brand, and field size only." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Soil health integrates physical, chemical, and biological evidence with management practices.", incorrect: "The source groups soil-health testing into physical, chemical, and biological assessment, interpreted alongside management practice." }
          },
          {
            id: "sh-2",
            prompt: "What is a field visual-soil-assessment method described in the source?",
            options: [
              { id: "a", label: "Make a 50-by-50 centimetre pit, take a 25-by-25 centimetre top-layer cone, break it on a flat surface, and examine it." },
              { id: "b", label: "Apply lime first and inspect the profile only after harvest." },
              { id: "c", label: "Judge structure only from a satellite image without visiting the field." },
              { id: "d", label: "Measure crop price instead of looking at the soil profile." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source outlines a field visual soil assessment using a pit and a top-layer cone for examination.", incorrect: "The field method uses a 50-by-50 centimetre pit and a 25-by-25 centimetre top-layer cone that is broken and examined." }
          },
          {
            id: "sh-3",
            prompt: "Which is a soil-health benefit of crop rotation highlighted in the source?",
            options: [
              { id: "a", label: "Breaking pest and disease cycles, reducing nutrient depletion, and helping maintain fertility." },
              { id: "b", label: "Guaranteeing identical nutrient demand every season." },
              { id: "c", label: "Removing all crop residues from the field." },
              { id: "d", label: "Eliminating the need to assess local soil conditions." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Rotation helps break pest and disease cycles, reduce nutrient depletion, and maintain soil fertility.", incorrect: "Crop rotation is used to manage pest and disease cycles, nutrient demand, and fertility\u2014not to eliminate soil assessment." }
          },
          {
            id: "sh-4",
            prompt: "Which effect of organic matter is consistent with the source?",
            options: [
              { id: "a", label: "It helps bind aggregates, supports nutrient availability and beneficial microorganisms, and increases water-holding capacity." },
              { id: "b", label: "It always reduces CEC and removes soil life." },
              { id: "c", label: "It prevents any need for crop rotation or erosion control." },
              { id: "d", label: "It makes local soil adaptation irrelevant when choosing a crop." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Organic matter supports aggregates, buffering, nutrient availability, CEC, beneficial biology, and water holding.", incorrect: "The source identifies multiple positive organic-matter functions, including aggregate stability, nutrient availability, CEC, beneficial microorganisms, and water holding." }
          }
        ]
      }
    },
    {
      id: "collect-soil-samples-for-soil-testing",
      index: 16,
      title: "Collect soil samples for soil testing",
      eyebrow: "Module 16",
      description: "Plan, collect, prepare, and label representative soil samples so laboratory results support defensible fertiliser and crop-management decisions.",
      lessons: [
        {
          id: "plan-a-representative-soil-sample",
          title: "Plan a representative soil sample",
          duration: "28 min",
          kicker: "Test the decision area, not a convenient handful",
          summary: "Use soil testing to frame fertiliser decisions, select an appropriate sampling time, map management zones, assemble clean materials, and prevent field bias before sampling begins.",
          outcomes: [
            "Explain how soil tests support efficient fertiliser decisions and production-cost control.",
            "Choose a sampling time and frequency that fit the cropping cycle and soil condition.",
            "Map homogeneous sampling areas and identify locations that would bias a representative sample."
          ],
          sections: [
            {
              heading: "Test soil before deciding what to supply",
              body: "A soil test can quantify key nutrients such as nitrogen, phosphorus, and potassium, together with pH, cation-exchange capacity, organic-matter content, and other relevant soil-health information. This evidence helps an advisor and grower make an informed fertilisation decision, apply fertiliser more efficiently, avoid over-fertilisation, and manage production cost. The laboratory result is not a crop prescription by itself: it becomes useful when the sample represents the field area and management decision under discussion.",
              callout: "A precise laboratory result cannot correct a sample that did not represent the field or the decision area."
            },
            {
              heading: "Choose the right sampling window",
              body: "Collect samples before the cropping cycle so the result can inform fertilisation management. Do not sample when soil is excessively wet or excessively dry because difficult conditions can affect the practical quality and consistency of collection. The source recommends testing every two to three years to observe change over time; intensively managed production may need annual testing. Keep timing consistent enough that a later result can be compared meaningfully with earlier records, while adapting the schedule to the crop plan and the intensity of management."
            },
            {
              heading: "Map zones and prepare the sampling kit",
              body: "Start with a map of the farm. Where a farm is heterogeneous\u2014for example, where slope, crop history, crop type, or farming system differs\u2014subdivide it into homogeneous sampling areas. Each distinct area needs its own sample if it could receive a different management decision. Assemble a clean auger, bucket, spade or shovel, permanent marker, and sample bags before entering the field. Avoid places that are not typical of the zone, including sites near fertiliser or liming applications, roads, fence rows, compost piles, or other localised disturbances."
            }
          ]
        },
        {
          id: "collect-prepare-and-label-the-composite",
          title: "Collect, prepare, and label the composite",
          duration: "32 min",
          kicker: "Protect sample integrity from field to laboratory",
          summary: "Collect enough evenly distributed subsamples at the appropriate depth, combine and dry them cleanly, then label the composite with the field history a laboratory report needs for interpretation.",
          outcomes: [
            "Collect and combine a representative set of subsamples at an appropriate soil depth.",
            "Prepare a composite sample without contaminating, overheating, or losing its field identity.",
            "Record the crop, fertiliser, lime, slope, and erosion context required for interpretation."
          ],
          sections: [
            {
              heading: "Take enough, well-distributed subsamples",
              body: "In each homogeneous sampling area, collect soil from at least ten locations; the source notes that a larger area may need around forty spots per hectare. More appropriately distributed spots improve representation. Take positions across the area, including edge and centre locations that are typical of the zone, while continuing to avoid atypical sites. Sampling depth must match the management question. The source identifies a primary-tillage depth of about 15 to 30 centimetres as common for vegetable root depth and a deeper 30 to 60 centimetre sample where a deeper investigation is required. Record depth so results are not compared as if they came from the same soil layer.",
              callout: "Composite samples represent a defined zone and depth; do not combine soil from different zones or layers merely to reduce laboratory cost."
            },
            {
              heading: "Make a clean, stable composite",
              body: "Mix soil from the selected spots thoroughly in a clean bucket to form one composite sample for the homogeneous area. Remove stones and visible plant or organic debris. If the sample is slightly wet, spread it on clean paper and air-dry it away from direct sunlight. Once dry, pulverise it using clean wooden material; do not use metal or stones. Place one kilogram of the prepared soil in a clean plastic bag. These controls prevent avoidable contamination, preserve a manageable sample, and make the laboratory submission traceable to a defined field area."
            },
            {
              heading: "Label the bag with the decision context",
              body: "Label the sample immediately with the farm owner\u2019s name, collection date, location, crops grown in the area during the previous three to five years, and the crop planned for the next season. Add the type and amount of fertiliser used in previous years, the date of the last lime application, and the slope and erosion rate. These details connect laboratory values with crop history and management conditions, allowing the advisor to interpret the result as field evidence rather than an anonymous number."
            }
          ]
        }
      ],
      assessment: {
        id: "collect-soil-samples-for-soil-testing-check",
        title: "Soil-sample collection check",
        description: "Apply representative sampling, sample preparation, and field-context recording principles to soil-testing decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "ss-1",
            prompt: "Why should a soil sample be collected before the cropping cycle?",
            options: [
              { id: "a", label: "So the result can inform fertilisation management before the crop is established." },
              { id: "b", label: "Because soil testing is useful only after harvest." },
              { id: "c", label: "To avoid recording any crop or fertiliser history." },
              { id: "d", label: "Because soil moisture and sample representativeness never matter." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Testing before the crop cycle gives the advisor and grower time to use the result in fertilisation management.", incorrect: "The source recommends testing before the cropping cycle so the result can guide fertilisation management." }
          },
          {
            id: "ss-2",
            prompt: "A farm contains an eroded hillside coconut area, a plain coconut area, a corn-legume area, and a lowland-rice area. What is the strongest sampling plan?",
            options: [
              { id: "a", label: "Combine all soil into one bag because the farm has one owner." },
              { id: "b", label: "Create separate samples for the homogeneous sampling areas because their conditions and decisions may differ." },
              { id: "c", label: "Sample only beside the road because it is easiest to reach." },
              { id: "d", label: "Take one subsample from the middle of the largest area and ignore the others." }
            ],
            correctOptionId: "b",
            feedback: { correct: "Correct. Heterogeneous land should be divided into homogeneous sampling areas, each with its own representative sample.", incorrect: "Slope, crop, and farming-system differences can create different sampling areas; keep them separate where management decisions may differ." }
          },
          {
            id: "ss-3",
            prompt: "Which collection method best represents a homogeneous vegetable sampling area?",
            options: [
              { id: "a", label: "Collect at least ten well-distributed subsamples, commonly at the 15-to-30-centimetre primary-tillage depth, then mix them into one composite." },
              { id: "b", label: "Take one shallow handful from a fertiliser band and send it directly to the laboratory." },
              { id: "c", label: "Collect from a compost pile and a fence row because they contain the most nutrients." },
              { id: "d", label: "Mix 15-to-30-centimetre and 30-to-60-centimetre soil into one bag without recording depth." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. A composite should be built from multiple representative locations within one zone and one appropriate depth.", incorrect: "Use multiple distributed subsamples from one representative zone and depth; avoid localised nutrient sources and do not mix different soil layers." }
          },
          {
            id: "ss-4",
            prompt: "A composite sample is slightly wet. Which handling and labelling practice follows the source guidance?",
            options: [
              { id: "a", label: "Air-dry it on clean paper away from sunlight, pulverise with clean wood, bag one kilogram, and label crop and management history." },
              { id: "b", label: "Dry it in direct sunlight, crush it with stones, and submit it without a location." },
              { id: "c", label: "Leave stones and plant debris in the bucket and use a metal tool to mix it." },
              { id: "d", label: "Discard the collection date and last lime application because laboratories do not need context." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source specifies clean paper, air drying away from sunlight, clean wooden pulverising, a one-kilogram bag, and a complete label.", incorrect: "Protect the sample from contamination and loss of context: air-dry away from sunlight, use clean wooden material, bag one kilogram, and record the field history." }
          }
        ]
      }
    },
    {
      id: "nursery-for-vegetable-production",
      index: 17,
      title: "Nursery for vegetable production",
      eyebrow: "Module 17",
      description: "Recognise high-quality vegetable seedlings and design a protected, practical nursery that supports healthy roots, uniform growth, and successful field establishment.",
      lessons: [
        {
          id: "recognise-a-high-quality-seedling",
          title: "Recognise a high-quality seedling",
          duration: "27 min",
          kicker: "Root quality drives field establishment",
          summary: "Use rooting, plant form, uniformity, and transplant response to distinguish a seedling that is ready for the field from one carrying nursery stress.",
          outcomes: [
            "Describe the root-system benefits associated with high-quality vegetable seedlings.",
            "Recognise traditional-nursery signals that increase seedling stress and transplant shock.",
            "Explain why early seedling quality influences establishment, flowering, and fruiting after transplanting."
          ],
          sections: [
            {
              heading: "Start with the root system",
              body: "A good rooting system supports healthy seedlings, efficient seed use, uniform and vigorous plants, and lower seedling losses. The source connects healthy roots with reduced transplant shock and better field establishment. In practice, a nursery decision should ask whether roots can establish quickly after transplanting, rather than judging a tray only by leaf colour or height. Seedling quality is an early production decision because weak roots can carry stress into the field before a crop-management response is possible.",
              callout: "Assess the seedling as a root-and-shoot system: a green canopy does not compensate for a weak root system."
            },
            {
              heading: "Recognise stress in a traditional seedling nursery",
              body: "The source describes traditional seedlings as having underdeveloped or weak roots, longer stems that indicate greater stress, and a high susceptibility to transplanting shock. These features make the crop less predictable at field establishment. Compare seedlings within a batch as well as against an expected standard: variation in vigour, stem form, and rooting can signal that spacing, light, moisture, drainage, soil condition, or pest protection needs improvement before transplanting begins."
            },
            {
              heading: "Connect nursery quality with the crop calendar",
              body: "High-quality seedlings can establish rapidly in the field, which the source associates with earlier flowering and fruiting than seedlings from a ground nursery. This benefit comes through faster establishment, not through skipping crop, field, or weather assessment. Use the nursery review to decide whether a batch is ready, needs more protection or recovery time, or should be rejected. A uniform, vigorous batch also makes subsequent irrigation, nutrition, scouting, and crop-stage decisions easier to time consistently."
            }
          ]
        },
        {
          id: "build-and-protect-an-improved-nursery",
          title: "Build and protect an improved nursery",
          duration: "33 min",
          kicker: "Improve the environment before the crop is transplanted",
          summary: "Apply practical nursery improvements for spacing, soil condition, water movement, light, rain, and insect exclusion so seedlings enter the field healthy and protected.",
          outcomes: [
            "Select practical nursery improvements for spacing, sowing, soil condition, raised beds, drainage, and light exposure.",
            "Explain how a nursery house and intact insect net reduce seedling contamination and pest-disease risk.",
            "Design a simple protected nursery that balances sun, rain, airflow, drainage, and exclusion of insect entry points."
          ],
          sections: [
            {
              heading: "Improve the nursery bed and growing space",
              body: "The source identifies wider spacing, planting in rows or line sowing, soil preparation, soil sterilisation, raised beds, drainage, rain cover where appropriate, insect netting, and a nursery area with good light exposure as practical improvements. These measures work together. Wider, orderly spacing supports more even growth and inspection; prepared and sterilised soil reduces avoidable risk; raised beds and drainage protect the root zone; and good light exposure supports strong seedlings. Select a package that fits the nursery site rather than relying on one improvement alone.",
              callout: "A protected nursery still needs good light and drainage. Protection should control stress, not create a dark or waterlogged growing environment."
            },
            {
              heading: "Use the nursery house as a health barrier",
              body: "A nursery house is important because it helps produce healthy, disease-free seedlings. The source identifies protection from soil contamination, rain, and excessively intense sunlight, as well as protection from insect pests and diseases using nets around the nursery. Inspect the enclosure for openings: an insect net only functions as an exclusion barrier when insects cannot enter through gaps. Treat the structure, net, entrance practice, and clean growing environment as linked controls rather than as separate features."
            },
            {
              heading: "Design a simple, practical protected nursery",
              body: "The source describes a strong, simple, practical, and effective nursery as protected from strong sun heat and strong rain, positioned openly without shade, and raised above the ground. It also notes that insect nets protect against sucking insects, while virus effects may take three to six weeks to become visible and seedlings can be infected before transplanting. Do not treat a symptom-free tray as proof that exclusion failed nowhere. Maintain intact netting and a clean, protected environment from the earliest seedling stage, then continue inspection before field planting."
            }
          ]
        }
      ],
      assessment: {
        id: "nursery-for-vegetable-production-check",
        title: "Vegetable-nursery quality check",
        description: "Apply root-quality, nursery-improvement, and seedling-protection principles to a practical vegetable-transplant decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "nv-1",
            prompt: "Which outcome is most closely associated with a good seedling root system in the source?",
            options: [
              { id: "a", label: "Better field establishment, reduced transplant shock, and fewer seedling losses." },
              { id: "b", label: "A guarantee that seedlings need no water after transplanting." },
              { id: "c", label: "Longer stems and greater susceptibility to transplant shock." },
              { id: "d", label: "A reason to avoid all nursery inspection." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links healthy roots with reduced stress, less loss, and stronger establishment in the field.", incorrect: "A good root system supports healthy, uniform seedlings, reduces transplant shock and losses, and improves field establishment." }
          },
          {
            id: "nv-2",
            prompt: "Which combination best signals a stressed traditional seedling nursery according to the source?",
            options: [
              { id: "a", label: "Underdeveloped roots, elongated stems, and high vulnerability to transplant shock." },
              { id: "b", label: "Healthy roots, uniform vigour, and rapid establishment." },
              { id: "c", label: "Raised beds, good drainage, and an intact insect net." },
              { id: "d", label: "An open, well-lit site with protection from strong rain." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source describes weak roots, longer stressed stems, and transplant-shock susceptibility in traditional seedlings.", incorrect: "The source contrasts traditional seedlings with weak roots, longer stressed stems, and high transplant-shock risk against high-quality seedlings." }
          },
          {
            id: "nv-3",
            prompt: "Which nursery-improvement package best follows the source guidance?",
            options: [
              { id: "a", label: "Use wider spacing and line sowing with prepared or sterilised soil, raised beds, drainage, appropriate rain cover, good light, and insect netting." },
              { id: "b", label: "Crowd seedlings in an unprepared flat area so they compete for light." },
              { id: "c", label: "Place the nursery in permanent deep shade and remove drainage to hold water." },
              { id: "d", label: "Use a single fertiliser input instead of managing spacing, soil, water, and pest entry." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The improved nursery combines practical controls for growing space, soil condition, drainage, protection, and light.", incorrect: "The source presents nursery improvement as a combined package: spacing, orderly sowing, soil preparation, raised drainage, appropriate cover, good light, and insect exclusion." }
          },
          {
            id: "nv-4",
            prompt: "Why must insect netting around a nursery have no openings, even when seedlings do not yet show virus symptoms?",
            options: [
              { id: "a", label: "Nets exclude sucking insects, and virus effects may take three to six weeks to appear after seedlings have already been infected." },
              { id: "b", label: "Openings improve disease protection by increasing insect access." },
              { id: "c", label: "Virus symptoms always appear immediately, so net integrity does not matter before transplanting." },
              { id: "d", label: "Netting replaces the need for light, drainage, and nursery hygiene." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links intact netting with protection from sucking insects and cautions that virus effects can be delayed.", incorrect: "Intact netting prevents insect entry; delayed virus symptoms mean seedlings can be infected before visible signs appear or before transplanting." }
          }
        ]
      }
    },
    {
      id: "open-field-seedling-production",
      index: 18,
      title: "Open-field seedling production",
      eyebrow: "Module 18",
      description: "Produce, protect, harden, and transplant bare-root seedlings through careful site selection, thin sowing, climate-responsive protection, and daily nursery management.",
      lessons: [
        {
          id: "prepare-and-sow-a-bare-root-nursery",
          title: "Prepare and sow a bare-root nursery",
          duration: "34 min",
          kicker: "Build the conditions for strong transplants",
          summary: "Select and prepare an open-field nursery site, manage the seedbed and weeds, then use thin, precise row sowing to produce vigorous bare-root seedlings.",
          outcomes: [
            "Compare dense traditional sowing with thin row sowing for seed use, aeration, vigour, and disease-transfer risk.",
            "Select and prepare a nursery site for light, drainage, soil condition, weed control, and raised-bed management.",
            "Apply precise thin-sowing principles for row spacing, depth, coverage, watering, and realistic seedling-loss allowance."
          ],
          sections: [
            {
              heading: "Replace dense sowing with orderly rows",
              body: "The source identifies densely sown traditional onion beds as a risk because they use a high seed volume, force seedlings to compete for nutrients, light, and space, produce weak plants, reduce aeration, and allow disease to move quickly from one seedling to another. Row sowing reverses these pressures: it uses less seed, reduces competition, improves aeration, supports strong healthy vigorous seedlings, and lowers disease-transfer incidence. Use the nursery layout to create space for individual seedling development and for practical inspection, weeding, watering, and removal of problem plants.",
              callout: "Thin, orderly sowing is a seedling-health practice, not simply a way to make a nursery look tidy."
            },
            {
              heading: "Select and prepare the nursery site before sowing",
              body: "Choose a site free from adjacent trees that would shade the bed and free from weeds. The source recommends the highest suitable position on the farm to reduce flooding damage, sandy loam as an optimum soil type, and raised beds as the preferred structure; wet areas may need high beds with deep furrows for drainage. An ideal soil has good aeration, holds useful water while draining excess water, and is fertile. Prepare the soil well before the intended sowing date, incorporate well-decomposed organic material and the locally appropriate nutrient inputs, shape the raised beds, then level, rake, and water about two weeks before sowing."
            },
            {
              heading: "Use a stale seedbed and precise thin sowing",
              body: "Before sowing, irrigate the prepared seedbed to encourage weed germination for about a week, then cultivate again to remove those weeds before the crop seeds are placed. Clean the bed before weeds flower or set seed. For solanaceous and brassica crops, the source gives an example of one-half gram of seed per running metre and row spacing of about eight to fifteen centimetres. Mark rows with a wooden stick, cover seeds gently by replacing soil, and water lightly after sowing. As a rough depth rule, do not sow seed deeper than twice its diameter. Plan for mortality in the bare-root system rather than crowding beds to compensate; the source notes an indicative mortality level of around 30 percent."
            }
          ]
        },
        {
          id: "protect-harden-and-transplant-bare-root-seedlings",
          title: "Protect, harden, and transplant bare-root seedlings",
          duration: "38 min",
          kicker: "Carry nursery quality into the field",
          summary: "Adapt nursery protection to weather, prevent pest and disease losses, harden seedlings before field conditions, and transplant bare-root plants with minimum root injury and shock.",
          outcomes: [
            "Select moisture, shade, rain, heat, and insect protection that fit dry, wet, or cool nursery conditions.",
            "Harden seedlings and schedule transplanting to minimise environmental and root-system shock.",
            "Use daily monitoring, cultural controls, and locally compliant interventions to manage nursery pests and disease risks."
          ],
          sections: [
            {
              heading: "Match seedling protection to the weather",
              body: "In a dry climate, keep beds moist but not waterlogged, check soil moisture, irrigate only when needed, and protect beds from strong sun with shade netting. A temporary jute-bag or similar cover can protect the top layer from drying, but remove it as soon as germination begins; continuing to cover emerged seedlings can reduce light and cause stretching. Check germination twice daily and protect seedlings from sucking insects that can transmit viral diseases. In wet conditions, protect beds from strong rain with suitable cover, but remove plastic after rain when sun breaks through to prevent overheating. In cool semi-tropical winter conditions, transparent plastic can trap heat and accelerate seedling development. Mulch or netting can help retain moisture for germination, but all covers must be managed in response to heat, light, and emergence.",
              callout: "A cover is a temporary climate control: remove or adjust it when it begins to create heat, darkness, or excess moisture rather than protection."
            },
            {
              heading: "Harden before transplanting and handle roots carefully",
              body: "For solanaceous and brassica seedlings, the source recommends gradual exposure to direct sunlight for five to seven days before transplanting and a gradual reduction in irrigation. Hardening prepares seedlings for field conditions and helps reduce transplant shock. Transplant late in the afternoon or on a cloudy day. Water the seedling beds beforehand and water the destination field so soil can contact roots well. Lift seedlings carefully with a tool that digs beneath the root system, separate plants gently, transport them in a container, and water them if they dry. Set bare-root seedlings slightly deeper than their nursery position, water again if needed, and do not transplant broken or very weak plants. During the usual seven- to fourteen-day root-establishment period, irrigate as required, inspect the field, and replace plants that die or are destroyed by insects."
            },
            {
              heading: "Monitor daily and manage pests and disease early",
              body: "Daily ground-nursery monitoring supports rapid action: remove weeds before they compete for space, light, and nutrients; inspect for leaf miners, caterpillars, sucking insects, beetle feeding, and nursery disease. The source uses cultural controls such as raised beds, appropriate spacing, avoiding excessive irrigation, watering early enough for the bed to dry before night, and rain protection to reduce damping-off risk. It also presents physical controls, intact netting, yellow or blue sticky traps, affected-leaf removal, caterpillar collection, and biopesticides such as neem extract as options. Where a crop-protection product is considered, use only a locally registered product, follow its label, and integrate it with cultural and physical controls rather than waiting for a serious outbreak."
            }
          ]
        }
      ],
      assessment: {
        id: "open-field-seedling-production-check",
        title: "Open-field seedling-production check",
        description: "Apply bare-root nursery, climate protection, hardening, transplanting, and daily pest-management principles to seedling-production decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "of-1",
            prompt: "What is the strongest reason to use thin row sowing rather than a densely sown traditional bare-root bed?",
            options: [
              { id: "a", label: "It reduces seed use and competition, improves aeration, supports vigorous seedlings, and reduces disease transfer." },
              { id: "b", label: "It guarantees that no seedling mortality will occur." },
              { id: "c", label: "It removes the need for site selection and drainage." },
              { id: "d", label: "It makes seedlings compete more strongly for light and nutrients." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links row sowing with less seed use, less competition, better aeration, stronger seedlings, and less disease transfer.", incorrect: "Thin row sowing improves the growing environment by reducing competition and disease-transfer pressure while supporting aeration and vigour." }
          },
          {
            id: "of-2",
            prompt: "Which site-and-bed preparation best follows the source guidance for an open-field bare-root nursery?",
            options: [
              { id: "a", label: "Use a weed-free, well-lit high site with suitable well-aerated soil, raised beds and drainage; prepare, level, and water the bed ahead of sowing." },
              { id: "b", label: "Place the nursery under trees in the farm\u2019s lowest flooded area so the bed stays moist." },
              { id: "c", label: "Sow into a weedy, unprepared bed and rely on crowding to suppress weeds." },
              { id: "d", label: "Use a flat compacted bed with no furrows because drainage reduces seedling growth." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source favours a weed-free, unshaded high site, suitable aerated soil, raised beds, drainage, and well-timed preparation.", incorrect: "Strong seedlings begin with site, soil, drainage, and weed management. Avoid shaded, weedy, low-lying, or poorly drained nursery positions." }
          },
          {
            id: "of-3",
            prompt: "Seedlings have just started emerging beneath a temporary mulch or jute cover in strong dry weather. What should the nursery manager do?",
            options: [
              { id: "a", label: "Remove the cover immediately to prevent light shortage and stretching, then continue to manage moisture and protection as needed." },
              { id: "b", label: "Leave the cover in place until transplanting so seedlings receive no direct light." },
              { id: "c", label: "Flood the bed every evening regardless of soil moisture." },
              { id: "d", label: "Stop checking germination because emergence proves all seedlings are healthy." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source says to remove mulch when seeds sprout to avoid etiolation from inadequate sun exposure.", incorrect: "Temporary covers protect germination, but they should be removed at emergence to prevent low-light stretching; manage water according to actual soil moisture." }
          },
          {
            id: "of-4",
            prompt: "Which transplanting sequence best reduces shock for bare-root seedlings?",
            options: [
              { id: "a", label: "Harden seedlings, transplant late in the afternoon or on a cloudy day, water nursery and field, lift roots carefully, set slightly deeper, and maintain establishment irrigation and checks." },
              { id: "b", label: "Transplant weak or broken seedlings at midday into dry soil and withhold water to harden them quickly." },
              { id: "c", label: "Pull seedlings sharply from dry beds, expose roots to sun, and avoid replacing plants that die." },
              { id: "d", label: "Wait for damping-off symptoms before managing moisture, spacing, drainage, weeds, or rain protection." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links hardening, low-stress timing, pre-watering, careful root handling, appropriate depth, irrigation, and follow-up checks with lower transplant shock.", incorrect: "Bare-root seedlings need gradual hardening, careful lifting, good root-soil contact, low-stress timing, establishment irrigation, and a field check for losses." }
          }
        ]
      }
    },
    {
      id: "protective-and-cellular-seedling-production",
      index: 19,
      title: "Protective and cellular seedling production",
      eyebrow: "Module 19",
      description: "Use cellular containers, clean growing media, protected germination, responsive seedling care, hardening, and quality checks to produce uniform, field-ready vegetable transplants.",
      lessons: [
        {
          id: "prepare-cellular-media-and-sow-for-uniformity",
          title: "Prepare cellular media and sow for uniformity",
          duration: "36 min",
          kicker: "Build a clean root environment in every cell",
          summary: "Choose an appropriate container and cell size, prepare and sterilise a balanced seedling medium, then sow, orient, cover, and water seeds for uniform emergence.",
          outcomes: [
            "Compare leaf pots, recycled containers, and seedling trays against scale, cost, reuse, media demand, and local availability.",
            "Select tray-cell size and growing-media qualities that fit crop seed size, canopy development, and transplant timing.",
            "Prepare, sterilise, fill, sow, and water a cellular tray without damaging germination or root-zone structure."
          ],
          sections: [
            {
              heading: "Choose the container and cell for the crop and schedule",
              body: "Container or cellular production can use leaf pots, plastic cups or polythene pots, and commercial seedling trays. Leaf pots can be locally available, low cost, organic, and suitable for a small area, but they are labour-intensive, can harbour insect eggs, and are generally single-use. Recycled cups and pots can be reused but create disposal and availability constraints and may require more media. Seedling trays are easy to handle and transport, reusable when durable, capable of producing high volumes, and use less media, although they can cost more and may not be available locally. Select the smallest practical cell when transplanting will occur on schedule; the source notes that smaller cells suit solanaceous and brassica crops, while larger cells suit cucurbits and provide more tolerance when transplanting is slightly delayed.",
              callout: "Cell size is a production-and-timing decision: the economical smallest cell becomes a quality risk when a transplant date is likely to slip."
            },
            {
              heading: "Balance the seedling medium and remove avoidable risks",
              body: "A good seedling medium combines nutrient content, porosity, and water-holding capacity. The source illustrates a mixture built from clean-area soil, well-decomposed manure, and sand or carbonised rice husk, with proportions adjusted to locally available materials. Vermicompost, well-decomposed farmyard manure, garden soil, cocopeat, sand, carbonised rice husk, and vermiculite can contribute different functions. Sieve material to obtain fine particles, mix thoroughly, and dampen it to the point at which it is neither too wet nor too dry. Sterilise the prepared, moist medium by heating and stirring evenly for the required time while preventing it from drying; steam helps control pathogens, insects, and weed seeds. Solarisation in a black or clear plastic bag in full sun is an alternative described by the source."
            },
            {
              heading: "Fill, sow, and water without disturbing the seed",
              body: "Fill trays and tap them gently so the substrate settles, but do not compress it. Make a planting hole and sow seed at about twice its diameter; deeper sowing can impair germination. Use one seed per cell. For very small seeds, lightly settle the substrate, place seed on the surface, and cover with a fine layer. When placing pre-germinated cucurbit seed, orient the emerging radicle downward. Use a sprinkler or fine-droplet sprayer so water does not wash seed out of its position. These small controls make emergence more uniform and preserve the root volume that will be carried into the field."
            }
          ]
        },
        {
          id: "manage-protected-germination-and-transplant-readiness",
          title: "Manage protected germination and transplant readiness",
          duration: "39 min",
          kicker: "Protect, feed, harden, and verify the transplant",
          summary: "Control protection, pre-germination, moisture, nutrition, hardening, and quality checks so cellular seedlings leave the nursery vigorous and adapted to field conditions.",
          outcomes: [
            "Manage tray covers, pre-germination, and germination conditions without overheating, drying, or delaying emergence.",
            "Use responsive watering, nutrition, and protective practices to reduce seedling stress and pest-disease risk.",
            "Harden and assess seedlings using root, leaf, stem, height, vigour, and uniformity evidence before transplanting."
          ],
          sections: [
            {
              heading: "Control germination rather than simply covering the tray",
              body: "Move newly sown trays into a protected nursery, use netting to reduce sucking-insect access and viral-disease risk, and use rice straw, paper, or sack material to limit drying and regulate temperature in cold conditions. Check daily and remove the cover once germination starts. Most seed can be sown directly, but the source identifies pre-germination as useful especially in winter or cold weather because it can speed and synchronise germination. Never soak coated seed, because soaking can remove its fungicide treatment. For seeds that need pre-germination, use a clean damp cloth and container, check regularly, and transfer seed to the tray when the radicle is just emerging; an overlong radicle can be damaged during sowing. A germination chamber offers controlled temperature and humidity, but trays still need checking several times a day, must not dry out or become too wet, and should not remain inside too long.",
              callout: "The right pre-germinated seed has a radicle just emerging\u2014not a long root that must be bent, broken, or delayed before sowing."
            },
            {
              heading: "Give water, nutrients, and protection responsively",
              body: "Maintain constant root-block moisture and never allow a seedling to wilt completely. Use gentle mist, water early enough for foliage to dry, check the root block before choosing a light or heavier watering, and inspect cells that dry more quickly. Overwatering can promote damping-off, especially in warm weather. The source distinguishes short-stay crops such as cucurbits, which may not need supplementary fertiliser if the medium is nutrient-rich, from seedlings that remain in trays longer, such as brassicas and solanaceous crops, which may require feeding. It describes a starter solution after emergence and root-zone or bottom-of-tray application to avoid leaf burn; translate this into a locally appropriate, labelled programme based on crop duration, media quality, and observed vigour. Fine-mesh shade net can reduce light and insect pressure, while polythene can protect from heavy rain. Calcium, phosphorus, and potassium are discussed in the source as supporting stronger tissue and disease resistance, but nutrient additions should always follow evidence and local product guidance."
            },
            {
              heading: "Harden, then assess the field-ready seedling",
              body: "Hardening makes a protected seedling strong enough for field conditions. The source describes gradual shade removal or movement into full sun, midday protection during the first days, and reduced water. It gives an indicative hardening period of three to five days for cucurbits and brassicas and five to seven days for solanaceous crops, followed by late-afternoon transplanting. Without hardening, seedlings may wilt and die in hot, dry conditions. At the transplanting stage, expect uniform growth and assess vigour, root colour, height, leaf colour, and stem thickness. Healthy roots are white rather than brown, leaves should be green rather than yellowish, stems should be sturdy, and the source cites a typical height of three to four inches. Use these signals together; a seedling is field-ready when it is both uniform and well hardened, not simply because it has reached a calendar date."
            }
          ]
        }
      ],
      assessment: {
        id: "protective-and-cellular-seedling-production-check",
        title: "Protected cellular seedling-production check",
        description: "Apply container choice, clean-media preparation, protected germination, responsive care, hardening, and seedling-quality principles to a transplant-production decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "pc-1",
            prompt: "A grower may need to delay transplanting a cucurbit crop slightly. Which tray choice best follows the source guidance?",
            options: [
              { id: "a", label: "Use a larger cell that accommodates cucurbit growth and reduces quality loss if transplanting is slightly delayed." },
              { id: "b", label: "Use the smallest possible cell because it always protects quality regardless of delay." },
              { id: "c", label: "Use a leaf pot only because it can never harbour pest eggs." },
              { id: "d", label: "Choose no container because all cellular systems require more media than bare soil." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links larger cells with cucurbits and with lower quality risk when transplant timing slips slightly.", incorrect: "Cell size should reflect crop growth and schedule. The source identifies larger cells for cucurbits and notes their extra tolerance to a slight transplant delay." }
          },
          {
            id: "pc-2",
            prompt: "Which preparation sequence best protects the quality of a cellular growing medium?",
            options: [
              { id: "a", label: "Mix nutrient, porous, and water-holding materials; sieve and moisten to a balanced condition; then sterilise without allowing the medium to dry." },
              { id: "b", label: "Heat completely dry medium until it changes colour, then compact it tightly into cells." },
              { id: "c", label: "Use unsieved materials with weed seeds and add water only after seedlings emerge." },
              { id: "d", label: "Compress the tray strongly so roots cannot move during germination." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source calls for balanced media, fine particles, correct moisture, and sterilisation that avoids heating the medium dry.", incorrect: "A high-quality medium combines nutrient content, porosity, water holding, fine texture, balanced moisture, and careful sterilisation; do not dry-heat or compact it." }
          },
          {
            id: "pc-3",
            prompt: "What is the most appropriate handling of pre-germinated bitter-gourd seed for cellular sowing?",
            options: [
              { id: "a", label: "Transfer it when the radicle is just emerging and place the radicle facing downward; do not wait until it becomes long." },
              { id: "b", label: "Soak coated seed until its treatment washes off, then sow it with the radicle facing upward." },
              { id: "c", label: "Keep seed in a germination chamber until roots become very long, then bend them into the cell." },
              { id: "d", label: "Sow several pre-germinated seeds in one cell at an arbitrary deep depth." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source identifies just-emerging radicles as ideal for sowing and shows cucurbit radicles oriented downward.", incorrect: "Use seed when the radicle is only emerging and orient a pre-germinated cucurbit radicle downward; long roots are more easily damaged during sowing." }
          },
          {
            id: "pc-4",
            prompt: "Which combination best indicates a cellular seedling is ready for field transplanting?",
            options: [
              { id: "a", label: "Uniform vigorous growth, white roots, green leaves, a sturdy stem, appropriate height, and completion of gradual hardening." },
              { id: "b", label: "Brown roots, yellow leaves, a thin stem, and no exposure to field-like conditions." },
              { id: "c", label: "Maximum height alone, regardless of root colour, vigour, or hardening." },
              { id: "d", label: "A calendar date alone, even if seedlings are wilted or uneven." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source combines quality cues\u2014roots, foliage, stem, height, vigour, and uniformity\u2014with hardening before field conditions.", incorrect: "Assess several indicators together and verify hardening. A field-ready seedling is uniform and vigorous, with healthy white roots, green leaves, a sturdy stem, appropriate height, and field adaptation." }
          }
        ]
      }
    },
    {
      id: "seedling-production-planning",
      index: 20,
      title: "Seedling production planning",
      eyebrow: "Module 20",
      description: "Plan seedling production from seed quality and crop layout through media, nursery method, and nutrient choices so the right number of healthy transplants is ready at the right time.",
      lessons: [
        {
          id: "select-quality-seed-and-compute-seedling-needs",
          title: "Select quality seed and compute seedling needs",
          duration: "35 min",
          kicker: "Turn crop layout into a traceable seed order",
          summary: "Read seed quality and packaging information, distinguish hybrid from open-pollinated seed, protect storage and seed-treatment integrity, and calculate the seedling quantity required for a planned area.",
          outcomes: [
            "Use label, source, origin, production date, storage condition, and germination information to assess seed quality before purchase or sowing.",
            "Compare hybrid and open-pollinated seed characteristics against the production objective and management context.",
            "Calculate target plant population and seed quantity from area, layout, crop-guide information, seed count, and a realistic replacement allowance."
          ],
          sections: [
            {
              heading: "Read seed quality before the nursery starts",
              body: "Good-quality seed supports high yield and produce quality only when crop management is also sound. The source directs learners to examine label instructions, seed packaging, storage condition, seed source and origin, and production date. Common packaging information includes purity, disease-protection information, germination percentage, company name, batch number, production and best-before dates, coating-film information, crop, variety, and seed type. Record the details that affect the production decision rather than treating seed as an interchangeable input. Storage and packaging determine viability; the source advises cool, dry, aerated storage and warns that moist conditions can cause seed to germinate in storage.",
              callout: "Seed quality is verified from traceable information and storage history\u2014not inferred from a packet\u2019s appearance alone."
            },
            {
              heading: "Match seed type and treatment to the plan",
              body: "The source describes hybrid seed as produced through a plant-breeding programme and associates it with improved pest and disease resistance or abiotic-stress tolerance, earlier maturity, higher yield, and more uniform fruit. Open-pollinated seed is described as arising through natural selection and, in the source comparison, as generally less resistant, later maturing, lower yielding, and less uniform. Use this as a planning comparison, then connect the seed choice to target market, crop calendar, risk, budget, and the grower\u2019s system. Film coating can protect stored seed and early seedlings, but coated seed should not be soaked before sowing because its protective film can be lost. Read the packet label and avoid duplicating pesticide treatments where the seed treatment already addresses the relevant risk."
            },
            {
              heading: "Compute seed needs from the actual layout",
              body: "Start with the intended crop area, planting geometry, and a crop guide when one is available. Convert area and spacing to the planned number of plants, then add a realistic allowance for replacement seedlings; the source exercise uses a 30 percent allowance. Finally, convert the required seedling count into grams or packets using the stated seeds-per-gram information. When a crop guide is unavailable, calculate the area occupied per plant from row width and in-row spacing, including practical layout features such as paths, canals, or crawling areas. This prevents seed orders that ignore the real field layout or leave no capacity for replanting after establishment losses."
            }
          ]
        },
        {
          id: "plan-media-method-and-nutrition-for-the-nursery",
          title: "Plan media, method, and nutrition for the nursery",
          duration: "31 min",
          kicker: "Design the production system before sowing",
          summary: "Select media, seedling-production method, nutrient source, and nursery protection as a connected system for healthy, disease-free seedlings.",
          outcomes: [
            "Specify growing-medium properties and locally available materials that support healthy seedling roots.",
            "Select a tray, leaf-pot, or improved-ground-nursery approach that fits the scale and production plan.",
            "Compare nutrient-source choices and use a protected nursery design to reduce avoidable seedling stress and contamination."
          ],
          sections: [
            {
              heading: "Choose media for root function, not convenience alone",
              body: "The source defines a good medium by high porosity, useful water-holding capacity, freedom from soil-borne disease, good nutrient content, and freedom from salinity and acidity. It lists decomposed manure, decomposed or carbonised rice hull, peat moss, garden soil, commercial media, coco coir dust, guano, and vermicast as possible materials. Select a medium by the functions it must perform: retain sufficient water, allow air into the root zone, supply or hold nutrients, and avoid pathogens or chemical stresses. A nutrient-rich medium such as one incorporating vermicompost can reduce the need for later fertiliser use, but it does not eliminate the need to monitor seedling condition."
            },
            {
              heading: "Select the method that matches the nursery plan",
              body: "The source identifies seed trays, leaf pots, and an improved ground nursery as seedling-production methods. Compare them against planned scale, availability of materials, labour, handling and transport requirements, root protection, and the planned transplant date. The choice should also align with the crop\u2019s seed size, growing period, expected field conditions, and the amount of media and protection the nursery can reliably provide. Use the method as part of a wider production plan that links seed quality, target plant number, growing medium, crop calendar, and field establishment rather than as an isolated equipment decision."
            },
            {
              heading: "Build nutrient and protection choices into the nursery plan",
              body: "The source groups seedling nutrient sources into organic and inorganic options, listing examples such as fish amino acid, vermi tea, activated microbial solution, balanced mineral fertiliser, calcium nitrate, calcium ammonium nitrate, and urea. The appropriate source must fit the medium, crop stage, observed vigour, and local product guidance; do not turn the category list into a universal application recipe. A nursery house helps maintain healthy, disease-free seedlings by protecting them from soil contamination, rain, intense sunlight, insect pests, and diseases. Combine media, method, nutrient strategy, and nursery protection early in planning so later care is a managed programme rather than a response to preventable stress."
            }
          ]
        }
      ],
      assessment: {
        id: "seedling-production-planning-check",
        title: "Seedling-production planning check",
        description: "Apply seed-quality, seedling-quantity, media, method, nutrient, and nursery-protection principles to plan a dependable seedling-production cycle.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "sp-1",
            prompt: "Which information set gives the strongest basis for checking the quality and traceability of a seed lot before planning nursery production?",
            options: [
              { id: "a", label: "Label instructions, source and origin, storage condition, purity and germination information, batch, production and best-before dates, and crop-variety details." },
              { id: "b", label: "Packet colour and the assumption that all seed of one crop is identical." },
              { id: "c", label: "Seedling height after transplanting only." },
              { id: "d", label: "A decision to ignore coating, germination, source, and storage information." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source identifies traceable label, package, source, origin, production, germination, and storage information as the basis for a quality seed decision.", incorrect: "Use the seed label and package to check source, origin, batch, dates, purity, germination, treatment, crop, variety, type, and storage context before nursery planning." }
          },
          {
            id: "sp-2",
            prompt: "How should a grower handle film-coated seed before sowing?",
            options: [
              { id: "a", label: "Read the packet label and sow without soaking so the protective coating is not removed; avoid duplicating a treatment already present on the seed." },
              { id: "b", label: "Soak it until the coating washes off so germination becomes faster." },
              { id: "c", label: "Ignore coating information and automatically add the same pesticide treatment." },
              { id: "d", label: "Store it in a moist sealed environment until it begins germinating." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source warns that soaking can make a protective film ineffective and directs growers to read the seed packet before adding treatment.", incorrect: "Film-coated seed should not be soaked. Preserve the treatment, read the label, and avoid duplicating pesticide application already addressed by the seed coating." }
          },
          {
            id: "sp-3",
            prompt: "A calculated field layout requires 665 tomato plants. Using the source exercise\u2019s 30% allowance for replanting, what seedling quantity should be planned?",
            options: [
              { id: "a", label: "About 865 seedlings." },
              { id: "b", label: "Exactly 665 seedlings, with no allowance." },
              { id: "c", label: "About 220 seedlings." },
              { id: "d", label: "About 1,330 seedlings." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. 665 plants plus a 30% allowance is approximately 865 seedlings, as shown in the source example.", incorrect: "Plan for replanting. The source exercise adds 30% to 665 target plants, giving approximately 865 seedlings before converting that quantity to seed weight or packet needs." }
          },
          {
            id: "sp-4",
            prompt: "Which nursery plan best connects media, method, nutrients, and protection?",
            options: [
              { id: "a", label: "Use a porous, water-holding, nutrient-supplying, disease-free, non-saline medium; choose trays, leaf pots, or an improved ground nursery for the plan; match nutrients to crop condition and product guidance; and use a nursery house for contamination, weather, and pest protection." },
              { id: "b", label: "Use any compact, saline medium, choose a method without considering scale, and treat nutrient and protection decisions as unrelated." },
              { id: "c", label: "Rely on fertiliser alone, regardless of medium quality, nursery method, or protection from rain and insects." },
              { id: "d", label: "Remove nursery protection so rain, intense sun, contamination, and insects can harden seedlings immediately." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source presents medium function, production method, nutrient-source choice, and nursery protection as linked planning decisions.", incorrect: "A dependable nursery begins with media quality and a suitable method, then integrates nutrients with crop condition and protects seedlings from contamination, damaging weather, pests, and disease." }
          }
        ]
      }
    },
    {
      id: "field-preparation-mulching-and-trellising",
      index: 21,
      title: "Field preparation, mulching, and trellising",
      eyebrow: "Module 21",
      description: "Prepare a productive, well-drained field and use mulch and trellises as connected systems for soil protection, water management, crop health, and accessible field work.",
      lessons: [
        {
          id: "prepare-the-field-and-raised-beds",
          title: "Prepare the field and raised beds",
          duration: "38 min",
          kicker: "Build the crop environment before planting",
          summary: "Assess the site, clear and prepare the soil, set a workable layout, and form raised beds and drainage that match crop, soil, season, water flow, and field operations.",
          outcomes: [
            "Use field history, soil, water, light, slope, access, crop-fit, and farm-resource evidence to assess a potential planting area.",
            "Explain how clearing, soil preparation, layout, testing, amendments, beds, and drainage work together before planting.",
            "Design raised beds and drainage around season, soil, waterlogging risk, crop operations, and root-zone protection."
          ],
          sections: [
            {
              heading: "Visit and assess the field before committing the crop",
              body: "The source begins with field selection: inspect soil quality, water availability, light direction and duration, field history, and topography, including contours on sloping land. It gives a practical light reference of at least six hours per day. During a field visit, discuss previous crops, pest and disease problems, fertilisation history, flooding, local crop patterns, and market prices with the farmer and surrounding growers. Check road proximity, signage, security, soil pH, texture, profile and colour, year-round water access, slope, sun direction, winds, crop and variety fit, labour, and input accessibility. This turns land preparation into a site-specific decision rather than a routine sequence applied to every plot.",
              callout: "A productive bed starts with a field decision: document the water, soil, light, history, slope, market, and resource conditions that will determine whether the crop can be managed well."
            },
            {
              heading: "Clear, cultivate, and lay out the work system",
              body: "Clear old crops, weeds, stones, and rocks before construction begins. The source recommends composting weeds and crop debris except infected or infested plants, and clearing weeds before they flower or set seed. Soil preparation disrupts weeds, breaks blocky structure, supports bed preparation and mulching, helps control insects and breeding sites, improves aeration and root growth, supports water holding, and improves nutrient uptake. Plough and harrow as appropriate, then use stakes, a measuring tape, and string to lay out the field while accounting for slope, sun, and wind. Check soil quality, including pH and nitrogen where possible, review field and crop history, obtain appropriate amendment advice when needed, and plan drainage around rainy-season water flow. A visible layout makes weeding, fertilising, spraying, irrigation, and movement easier to manage."
            },
            {
              heading: "Form beds and drainage for the season and soil",
              body: "The source warns that earthing up without raised beds can be labour-intensive, damage surface roots, complicate irrigation through runoff, and contribute to stem rot where stems are covered. Raised-bed preparation creates favourable structure, reduces waterlogging, supports furrow irrigation and rainy-season drainage, avoids compaction in the growing area, and organises field work. Use a roughly one-metre bed width with drainage canals, incorporate nutrients based on soil pH and nutrient evidence, then level and form the beds. Adjust height to soil and season: the source gives approximately ten to twenty centimetres in dry periods and thirty to fifty centimetres in rainy periods, with bed preparation completed about two weeks before planting. Build drainage canals before heavy rain; waterlogging reduces soil aeration, damages roots, and can lead to wilting."
            }
          ]
        },
        {
          id: "use-mulch-and-trellises-as-crop-management-systems",
          title: "Use mulch and trellises as crop-management systems",
          duration: "37 min",
          kicker: "Protect the soil and support the crop",
          summary: "Select, install, and manage plastic or organic mulch and crop-appropriate trellises to improve moisture, weed, disease, erosion, fruit quality, crop access, and field operations.",
          outcomes: [
            "Compare plastic and plant-based mulches for their soil, water, crop-health, labour, cost, and disposal implications.",
            "Install mulch so it protects the bed without creating heat, humidity, root, or environmental problems.",
            "Select and time trellising for crop family, growth habit, field work, wind protection, light exposure, and harvest access."
          ],
          sections: [
            {
              heading: "Use mulch for more than weed suppression",
              body: "Mulching is a layer placed on the bed primarily to conserve soil moisture and suppress weeds. The source describes mulch, drip irrigation, green manuring, and rotation as complementary field improvements. Plastic mulch can suppress weeds, reduce nutrient leaching, conserve moisture, improve aeration and infiltration, reduce waterlogging and erosion, and keep fruit off soil. Plant-based mulch\u2014such as grasses, rice straw, maize stalks, banana leaves, water hyacinth, and crop residues\u2014can also reduce weeds and fruit-soil contact, conserve moisture, protect against rain damage, improve aeration and infiltration, contribute organic nutrients through decomposition, and cool soil in hot weather. Select the material around the whole field system, including water, disease pressure, labour, access, budget, and disposal.",
              callout: "Mulch is an active soil-management layer. Its value depends on bed preparation, water control, material condition, installation quality, and follow-up\u2014not its presence alone."
            },
            {
              heading: "Install and manage mulch without creating new risks",
              body: "Plastic mulch carries a higher initial cost and must be installed tightly over a well-pulverised, level bed. Loose installation or air pockets beneath the plastic can create damaging heat during crop establishment, while extra humidity and heat can worsen existing fungal or bacterial problems. The source advises avoiding both loose plastic and excessive tension, preparing the soil so mulch sits snugly, checking plastic quality and thickness, and not using plastic beyond its suitable crop-cycle life. Handle used plastic responsibly: collect it for an available recycling route and do not burn it or leave it in the field. For straw mulch, level and water the bed first, apply a layer about eight to ten centimetres thick before sowing or transplanting, make planting holes, and keep mulch away from the plant base. Organic mulch can be labour-intensive, may encourage rats or chickens, can create rot under excessive humidity, and may be scarce at larger commercial scale."
            },
            {
              heading: "Trellis early and build it for crop work",
              body: "A trellis is a light wood or metal framework that supports shrub and climbing vegetables. It improves plant performance by supporting crops against strong winds, increasing light exposure and photosynthesis, maximising space, improving air circulation, simplifying pest and disease monitoring, keeping fruit off the ground, and easing harvest and maintenance such as pruning. For cucurbits and legumes, the source recommends preparing a vertical trellis before transplanting so vines have a ready crawling area and are not stressed by late training; do not sow if the needed trellising materials are not ready. For solanaceous crops, install support soon after transplanting\u2014within roughly seven to fourteen days in the source guidance\u2014to support growth and avoid later disturbance to flowers. Use strong, practical materials at adequate spacing and height, place posts before or soon after transplanting, tie them together securely, and fit netting or a suitable string, bamboo, or wire alternative. Clean, roll, and store reusable netting after harvest."
            }
          ]
        }
      ],
      assessment: {
        id: "field-preparation-mulching-and-trellising-check",
        title: "Field-preparation, mulching, and trellising check",
        description: "Apply site appraisal, clearing, soil and bed preparation, drainage, mulch installation, and crop-specific trellising principles to a practical vegetable-field plan.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "fm-1",
            prompt: "Which field-assessment approach best follows the source guidance before starting vegetable bed preparation?",
            options: [
              { id: "a", label: "Review soil, water, light, history, flooding, slope, sun, wind, crop fit, labour, input access, local crops, and market context with the farmer." },
              { id: "b", label: "Select the field only because it is the closest plot, without checking soil, water, light, history, or field risk." },
              { id: "c", label: "Begin planting first and investigate drainage or pest history only after a crop failure." },
              { id: "d", label: "Use current crop price alone to replace all field and farm evidence." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source frames field preparation around a broad site visit that combines production, environmental, operational, and market evidence.", incorrect: "Start by documenting soil, water, light, history, flooding, topography, crop fit, access, labour, inputs, and local market context with the farmer." }
          },
          {
            id: "fm-2",
            prompt: "Why are raised beds and drainage canals particularly important for a vegetable field entering the rainy season?",
            options: [
              { id: "a", label: "They reduce waterlogging, protect root-zone aeration, support drainage and furrow irrigation, and make field work more systematic." },
              { id: "b", label: "They intentionally keep roots saturated so wilting cannot occur." },
              { id: "c", label: "They remove the need to assess slope or water flow." },
              { id: "d", label: "They make soil testing and nutrient planning unnecessary." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links raised beds and drainage with less waterlogging, better root-zone conditions, drainage, and more manageable field operations.", incorrect: "Raised beds and canals must be designed around season, soil, slope, and water movement to limit waterlogging and maintain aerated rooting conditions." }
          },
          {
            id: "fm-3",
            prompt: "Which mulch-management plan best avoids the key risks identified in the source?",
            options: [
              { id: "a", label: "Prepare a level bed, install plastic snugly without looseness or excessive tension, manage humidity and disease risk, and collect used plastic for recycling rather than burning or leaving it in the field." },
              { id: "b", label: "Leave loose plastic over cloddy soil so air pockets heat the bed, then burn it after harvest." },
              { id: "c", label: "Pile organic mulch directly against every plant base and ignore wet-season rot risk." },
              { id: "d", label: "Use mulch without considering bed level, soil moisture, material quality, environmental disposal, or crop health." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The plan addresses installation quality, heat and humidity risks, soil preparation, and responsible post-use handling.", incorrect: "Mulch requires a prepared level bed, suitable tension, humidity and disease awareness, and responsible disposal; do not create air pockets, burn plastic, or ignore wet mulch against stems." }
          },
          {
            id: "fm-4",
            prompt: "When should trellising be prepared for cucurbit crops, and why?",
            options: [
              { id: "a", label: "Before transplanting, so plants have a ready vertical crawling area and vines are not stressed by late training after they begin growing on the ground." },
              { id: "b", label: "Only after harvest, because trellises do not affect crop growth or field work." },
              { id: "c", label: "After vines have crawled on the ground for several weeks, so training creates the greatest disturbance." },
              { id: "d", label: "Never; cucurbits cannot benefit from vertical support." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source advises preparing cucurbit and legume trellises before transplanting to avoid delayed training stress and provide a ready climbing structure.", incorrect: "For cucurbits and legumes, have materials and a vertical support ready before transplanting. Late installation can disturb vines that have already begun crawling on the ground." }
          }
        ]
      }
    },
    {
      id: "transplanting",
      index: 22,
      title: "Transplanting",
      eyebrow: "Module 22",
      description: "Prepare seedlings and field conditions, select the right transplanting stage and time, establish plants without root or heat stress, and recover missing stands quickly.",
      lessons: [
        {
          id: "prepare-seedlings-and-field-for-transplanting",
          title: "Prepare seedlings and field for transplanting",
          duration: "33 min",
          kicker: "Make the transition planned rather than stressful",
          summary: "Coordinate mulch, trellis, nutrient placement, moisture, hardening, plant stage, and field readiness so transplanting begins with the highest possible establishment potential.",
          outcomes: [
            "Confirm that mulch, trellising, planting holes, nutrient placement, and seedling moisture are ready before transplanting begins.",
            "Use gradual hardening and plant-stage cues to reduce transplant shock and avoid over-mature transplants.",
            "Schedule transplanting around heat exposure, seedling condition, field readiness, and crop-specific development."
          ],
          sections: [
            {
              heading: "Complete the field-readiness checks before moving seedlings",
              body: "Transplanting is the transfer of seedlings from a seedbed, tray, or leaf cell to their permanent field position. The source directs the grower to verify that plastic or organic mulch is properly placed, that trellises are installed before transplanting where needed, and that planting holes are ready. If basal fertiliser was not incorporated before mulch installation, prepare holes and apply the appropriate nutrient inputs three to five days before transplanting rather than placing roots directly against fertiliser. Water seedlings in the morning of transplanting and water the field bed to reduce stress. In hot weather, recheck tray moisture one to two hours before planting and water if the root block has dried so it remains intact when removed from the tray.",
              callout: "The field, planting hole, mulch, nutrient placement, support system, and seedling root block must all be ready at the same time; otherwise transplanting transfers avoidable stress into the crop."
            },
            {
              heading: "Harden seedlings before they face field conditions",
              body: "Hardening reduces transplant shock, supports faster field establishment, and promotes vigorous growth. The source recommends gradually removing shade or moving seedlings into full sun, beginning with short exposure and increasing it over following days, while protecting seedlings at midday during the first days and gradually reducing both amount and frequency of watering. It gives an indicative start of three to five days before transplanting for cucurbits and brassicas and five to seven days for solanaceous crops. Hardening is deliberate adaptation, not neglect: it prepares seedlings raised under protected conditions for heat, wind, light, and water conditions in the field."
            },
            {
              heading: "Use development stage and field readiness to decide timing",
              body: "The source identifies a practical stage of two true leaves for cucurbits and four true leaves for solanaceous crops, distinguishing these from cotyledons or seed leaves. It also gives crop and season examples for time from sowing, including a longer window for onions and a warning that over-mature onion seedlings can reduce bulb size or delay bulbing. Use true-leaf stage, root quality, crop type, and field readiness together rather than waiting for one calendar number. Do not delay until seedlings are overgrown: the source associates overgrown transplants with lower yield, greater disease susceptibility, and a shorter productive life. Plan sowing from the date the field can genuinely receive the crop."
            }
          ]
        },
        {
          id: "establish-transplants-and-protect-the-stand",
          title: "Establish transplants and protect the stand",
          duration: "34 min",
          kicker: "Protect roots, cotyledons, and early recovery",
          summary: "Use careful tray handling, correct depth and timing, water and heat protection, nutrient safeguards, monitoring, and timely replacement to secure a uniform field stand.",
          outcomes: [
            "Remove tray-grown seedlings without breaking the root block, stem, cotyledons, or field planting sequence.",
            "Plant at the correct level and time of day, then protect and water seedlings to reduce heat and transplant shock.",
            "Monitor, replant, and address common transplanting problems without causing fertiliser or pest damage."
          ],
          sections: [
            {
              heading: "Move each seedling from tray to bed with the root block intact",
              body: "The source sequence begins by watering both seedlings and bed in the morning. Gently remove a seedling by pushing upward from the bottom of the tray while supporting the stem, then set it at the same soil level as its root block\u2014neither too deep nor too shallow. Do not cover the cotyledons because they provide stored food for the young plant. Water after transplanting, inspect the field daily, and quickly replace seedlings that wilt or die so missing stands do not remain unmanaged. This sequence protects the root block, prevents avoidable stem injury, preserves early seedling reserves, and keeps the planting population close to the plan.",
              callout: "Correct depth is a root-and-shoot decision: protect the root block with soil contact while keeping cotyledons above the soil surface."
            },
            {
              heading: "Choose low-stress planting conditions and moderate heat",
              body: "Transplant in the afternoon or during lower sun exposure. The source cautions against morning transplanting when severe sun is expected, especially for seedlings that are not well hardened or have been raised in an open field, because high temperatures increase shock, poor recovery, and missing stands. After planting, use soil, rice straw, or a palm leaf around the plant where appropriate to reduce heat stress radiating from the bed or reflected by plastic mulch. These actions complement hardening; they do not replace the need for a properly prepared, watered seedling and field."
            },
            {
              heading: "Prevent nutrient burn and act on common early problems",
              body: "Do not allow roots to touch inorganic fertiliser. When nutrients have not been incorporated before mulch installation, recover them with soil before placing the transplant. The source notes that a root-zone nutrient drench may be used where a basal fertiliser was not placed or shock is more likely, but it warns that fertiliser solution should not touch leaves because it can cause burning or necrosis; rinse affected leaves with water if splashing occurs and follow locally appropriate, labelled nutrient guidance. Common problems include planting too shallowly, using seedlings that are too old, and early pest damage such as crickets. Daily inspection, correct planting depth, rapid replacement, and physical protection options such as a cut drinking-straw collar can support stand recovery without delaying action until losses become severe."
            }
          ]
        }
      ],
      assessment: {
        id: "transplanting-check",
        title: "Transplanting check",
        description: "Apply field-readiness, hardening, stage, handling, placement, heat-management, and stand-recovery principles to a practical transplanting decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "tp-1",
            prompt: "Which preparation sequence best follows the source before tray-grown seedlings are moved to the field?",
            options: [
              { id: "a", label: "Verify mulch and trellis readiness, prepare planting holes and nutrient placement in advance, water seedlings and bed, and recheck tray moisture in hot conditions." },
              { id: "b", label: "Move dry seedlings first, then decide later whether mulch, support, holes, water, or nutrient placement are needed." },
              { id: "c", label: "Place roots directly on fertiliser granules so early growth is accelerated." },
              { id: "d", label: "Leave a dry root block so it breaks apart easily when pulled from the tray." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects prepared mulch, trellising, holes, appropriate nutrient placement, and morning moisture checks with lower transplant stress.", incorrect: "Prepare the field systems first and protect the root block: verify mulch and support, prepare holes and nutrient placement in advance, water the bed and seedlings, and recheck moisture before planting in heat." }
          },
          {
            id: "tp-2",
            prompt: "What is the purpose of hardening seedlings before transplanting?",
            options: [
              { id: "a", label: "To adapt seedlings gradually to field conditions, reduce transplant shock, support fast establishment, and promote vigorous growth." },
              { id: "b", label: "To keep seedlings permanently in shade and increase watering until transplanting day." },
              { id: "c", label: "To make seedlings older than their appropriate stage before the field is ready." },
              { id: "d", label: "To remove cotyledons before planting." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Gradual sun exposure and water reduction prepare seedlings for field conditions and reduce shock.", incorrect: "Hardening gradually increases field-like exposure while reducing protection and watering so the seedling can establish more successfully after transplanting." }
          },
          {
            id: "tp-3",
            prompt: "Which transplant placement and handling approach is correct for a tray-grown vegetable seedling?",
            options: [
              { id: "a", label: "Push it gently from the tray bottom while supporting the stem, plant at the same level, keep cotyledons uncovered, and water after planting." },
              { id: "b", label: "Pull it by the leaves, bury the cotyledons, and leave the root block dry after transplanting." },
              { id: "c", label: "Plant it deeply on top of untreated inorganic fertiliser so roots contact the material directly." },
              { id: "d", label: "Break the root block apart before placing it in a shallow hole." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source specifies bottom-up tray removal, stem support, same-level planting, exposed cotyledons, and watering after transplanting.", incorrect: "Protect the root block and seedling reserves: remove gently from below, support the stem, plant at the original level, keep cotyledons above soil, and water after planting." }
          },
          {
            id: "tp-4",
            prompt: "A field is hot and reflective plastic mulch increases heat around recently planted seedlings. What is the strongest immediate transplant-management response?",
            options: [
              { id: "a", label: "Transplant in the afternoon or lower sun, use suitable local cover around plants to reduce reflected heat, inspect daily, and replace seedlings that fail." },
              { id: "b", label: "Transplant at the hottest morning period and wait until the end of the season to check missing stands." },
              { id: "c", label: "Apply fertiliser spray to leaves without checking for burn risk." },
              { id: "d", label: "Bury cotyledons deeply under mulch and leave roots in contact with fertiliser." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source recommends lower-sun transplanting, heat moderation around the plant, daily checks, and rapid replacement of losses.", incorrect: "Avoid severe sun at transplanting, reduce heat stress from the bed or mulch where needed, monitor the stand daily, and replace losses quickly." }
          }
        ]
      }
    },
    {
      id: "water-management",
      index: 23,
      title: "Water management",
      eyebrow: "Module 23",
      description: "Manage the water-air balance in the root zone by reading soil moisture, crop and climate demand, irrigation-system performance, seasonal risk, drainage, and water quality.",
      lessons: [
        {
          id: "read-water-air-balance-and-crop-demand",
          title: "Read water-air balance and crop demand",
          duration: "38 min",
          kicker: "Irrigate the root zone, not a schedule alone",
          summary: "Assess the water and air available to roots, recognise over- and under-watering stress, read soil moisture by feel and appearance, and adjust water decisions for soil, crop, growth stage, and weather.",
          outcomes: [
            "Explain why a stable water-air balance supports healthy root function, nutrient uptake, and crop growth.",
            "Recognise field signs of overwatering and underwatering before stress escalates into yield loss.",
            "Use soil texture, structure, moisture feel, crop stage, and climatic demand to guide irrigation frequency and quantity."
          ],
          sections: [
            {
              heading: "Manage water and air together in the root zone",
              body: "The source defines water management as managing the ratio of water and air in each soil type to suit the cultivated crop. Root or absorbent hairs need a consistently moist environment, but fluctuations in water-air ratio create stress. Healthy roots are white or nearly white, fresh looking, and earthy smelling; unhealthy roots may become orange, brownish, or blackish. Roots need contact with soil particles, air, and water. They use oxygen to produce energy for nutrient uptake, while dissolved nutrients move to roots in water. Water also supports photosynthesis, mineral transport, turgidity, and temperature regulation. The advisor\u2019s task is therefore to preserve a functioning root zone rather than simply maximise the amount of water applied.",
              callout: "A water decision is also an air decision: observe roots, soil condition, and crop response before increasing irrigation."
            },
            {
              heading: "Recognise both oversupply and undersupply stress",
              body: "Overwatering and fluctuating supply can contribute to cracking in crops such as tomato and bitter gourd, a more favourable environment for fungal and bacterial diseases, dark root or lower-stem colour, wet black patches, lower-leaf drop, yellowing, wilting, and nutrient leaching. Underwatering can cause leaf wilting and death, distorted young leaves, burned mature-leaf tips, blossom-end rot in tomato and pepper, deformed cucumber and bean fruit, flower abortion, stunting, greater pest vulnerability, and reduced yield. Diagnose the pattern rather than reacting to one symptom alone: wilting can occur under both root-zone saturation and water shortage, so root condition, soil feel, drainage, recent weather, and irrigation history matter."
            },
            {
              heading: "Measure moisture against soil, crop, stage, and climate",
              body: "The source presents an auger or sampling pipe and a feel-or-appearance method for assessing soil moisture. A ball is formed by squeezing soil firmly in the hand; a ribbon is formed by pressing soil between thumb and forefinger. Sandy soils are porous, allow quick water flow, and hold less water; loams retain moisture while remaining relatively porous; clay soils hold more water but absorb and release it slowly. Apply less water but more frequently in sandy soil to reduce leaching and waste. Soil structure also matters: granular and aggregated structures allow faster downward movement than platey or massive structures. Adjust water for critical crop stages such as flowering, fruit set, and fruit development, and for evaporative demand, which rises in sunny, hot, dry, and windy conditions and falls in cooler, cloudier, humid, and less windy conditions."
            }
          ]
        },
        {
          id: "design-efficient-seasonal-water-management",
          title: "Design efficient seasonal water management",
          duration: "36 min",
          kicker: "Conserve, apply, drain, and verify water",
          summary: "Choose practical irrigation and water-saving practices, manage dry- and wet-season risks, and verify that the water source itself supports safe vegetable production.",
          outcomes: [
            "Compare irrigation-system performance and apply water deeply enough to meet the root-zone need without repeated partial saturation.",
            "Integrate mulch, catchment, contouring, low-input irrigation, raised beds, and open drainage into seasonal water planning.",
            "Screen irrigation water for unsafe wastewater use, salinity, pH, chlorine, and harmful contaminants before using it on vegetables."
          ],
          sections: [
            {
              heading: "Choose a practical system and wet the intended root zone",
              body: "Watering-system choice depends on efficiency and practicality in the local area. The source gives indicative efficiency ranges for common approaches and presents drip irrigation as highly efficient. Its rule of thumb is that irrigation run longer at lower pressure can penetrate more deeply and saturate the soil better. It contrasts one fully saturating irrigation per day with two irrigations that leave soil unsaturated. Apply this principle with the soil-moisture evidence from the field: the aim is to meet the crop\u2019s root-zone demand while avoiding leaching, runoff, saturation, and unnecessary pumping or labour. Mulch, planting system, protected production, drought-tolerant varieties, and grafted seedlings can further influence the water-management plan.",
              callout: "Irrigation frequency alone is not a performance measure. Check whether water reaches the relevant root zone and whether the soil retains the needed balance of water and air."
            },
            {
              heading: "Conserve water in dry periods and drain it in wet periods",
              body: "For dry-season conservation, the source recommends mulch and cover crops to conserve soil moisture; small pits, micro-catchments, ponds, dams, and rainwater catchment to retain water; contour farming to slow downslope flow; and low-input systems such as drip irrigation. It frames these through the three Rs: recharge, retention, and reuse. Reuse requires safeguards: water from handwashing and drainage systems should be stored and treated before disposal or reuse, while untreated wastewater must not be used for irrigation or fertigation. In wet seasons, use raised beds, drainage canals, and clear open channels with barriers removed so groundwater and surface water do not rise into the root zone. These measures protect root aeration and reduce the waterlogging stress that drives root damage and wilt."
            },
            {
              heading: "Verify water quality before irrigation",
              body: "Water quantity does not compensate for poor water quality. The source identifies water pH, salinity, chlorine, and harmful substances as practical checks. It states an ideal pH range for vegetable growth of 6.0 to 7.5, warns that high salt levels can salinise soil, gives an electrical-conductivity reference below 0.8 dS/m, and notes that high chlorine can damage roots and reduce yield. Water containing harmful substances such as heavy metals or pesticides should not be used for vegetable production. Treat these values as screening indicators within local testing and advisory systems; combine them with source protection, safe storage, and the explicit prohibition on using untreated wastewater for irrigation or fertigation."
            }
          ]
        }
      ],
      assessment: {
        id: "water-management-check",
        title: "Water-management check",
        description: "Apply root-zone water-air balance, soil-moisture assessment, crop demand, irrigation, seasonal water management, drainage, and water-quality principles to a field decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "wm-1",
            prompt: "Why must water management protect both soil water and soil air around crop roots?",
            options: [
              { id: "a", label: "Roots need contact with soil particles, water, and air; oxygen supports energy for nutrient uptake while water carries dissolved nutrients to roots." },
              { id: "b", label: "Roots function best when all pore space is permanently filled with water." },
              { id: "c", label: "Only leaf colour matters; root condition and soil air do not affect water decisions." },
              { id: "d", label: "Water management only concerns field appearance, not crop growth or nutrient movement." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links root health with soil-particle contact, water, air, oxygen-driven energy, and dissolved nutrient uptake.", incorrect: "Water and air must be balanced. Roots require oxygen for energy and water for nutrient transport, so saturated or dry soil can both disrupt growth." }
          },
          {
            id: "wm-2",
            prompt: "What irrigation pattern best follows the source guidance for a sandy soil?",
            options: [
              { id: "a", label: "Apply smaller quantities more frequently than on loam or clay, while checking root-zone moisture to avoid leaching and waste." },
              { id: "b", label: "Apply the largest possible volume infrequently because sandy soil stores water for a long time." },
              { id: "c", label: "Irrigate exactly like clay without checking texture, drainage, or moisture feel." },
              { id: "d", label: "Avoid irrigation because sandy soil always contains enough air." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Sandy soil is porous and drains quickly, so the source recommends less water per event but more frequent application to reduce leaching and waste.", incorrect: "Sandy soils hold less water and transmit it quickly. Use smaller, more frequent applications and verify the root-zone result rather than copying a clay-soil schedule." }
          },
          {
            id: "wm-3",
            prompt: "Which seasonal water-management plan is most defensible?",
            options: [
              { id: "a", label: "Use mulch, cover crops, catchment, contouring, and low-input irrigation for dry periods; use raised beds, clear drainage canals, and open channels for excess water in wet periods." },
              { id: "b", label: "Use the same water plan in dry and wet periods, regardless of rainfall, drainage, or root-zone saturation." },
              { id: "c", label: "Block drainage canals in the rainy season so water remains close to crop roots." },
              { id: "d", label: "Use untreated wastewater whenever dry-season irrigation water is scarce." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source combines water conservation and capture for dry periods with raised beds and maintained drainage for wet periods, while prohibiting untreated wastewater use.", incorrect: "Seasonal planning changes with the water risk: conserve and retain water during dry periods, but protect roots from excess water through raised beds and open drainage in wet periods." }
          },
          {
            id: "wm-4",
            prompt: "Which water-source decision best follows the source water-quality guidance?",
            options: [
              { id: "a", label: "Use screened water with suitable pH and low salinity, chlorine, and harmful contaminants; do not use untreated wastewater for irrigation or fertigation." },
              { id: "b", label: "Use any wastewater directly because the crop will filter harmful substances before harvest." },
              { id: "c", label: "Ignore water salinity and contaminants if the irrigation system is efficient." },
              { id: "d", label: "Add more irrigation water to dilute any water-quality problem without testing or source control." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Water must be screened for pH, salinity, chlorine, and harmful contaminants, and untreated wastewater is not acceptable for irrigation or fertigation.", incorrect: "Efficient application cannot make unsafe water safe. Screen water quality and keep untreated wastewater out of vegetable irrigation and fertigation." }
          }
        ]
      }
    },
    {
      id: "irrigation-systems",
      index: 24,
      title: "Irrigation systems",
      eyebrow: "Module 24",
      description: "Compare irrigation systems by crop stress, field performance, efficiency, practical constraints, and farmer capacity to recommend a system that fits the crop and site.",
      lessons: [
        {
          id: "compare-irrigation-systems-and-crop-stress",
          title: "Compare irrigation systems and crop stress",
          duration: "37 min",
          kicker: "Match water delivery to crop response",
          summary: "Recognise critical crop stages and water-stress effects, select an appropriate time to water, and compare hand, sprinkler, surface, and drip irrigation by delivery pattern, strengths, limitations, and efficiency.",
          outcomes: [
            "Identify crop stages and stress effects that require careful irrigation planning.",
            "Schedule watering to reduce avoidable leaf wetness, heat stress, and poor crop response.",
            "Compare hand, overhead, surface, and drip systems using distribution, disease, labour, cost, field condition, and efficiency evidence."
          ],
          sections: [
            {
              heading: "Protect crops at their water-sensitive stages",
              body: "The source highlights vegetative, flowering, and fruiting stages as critical periods for water stress, with vegetative attention especially important during the first two weeks after transplanting. It shows how drought and flooding can produce different but serious outcomes: brassicas may bolt or rot; legumes may lose flowers and pods or become disease-prone; root vegetables may have restricted enlargement, cracking, or disease; and solanaceous and cucurbit crops may show flower or fruit drop, blossom-end rot, cracking, disease development, and stunting. The field advisor should protect crop moisture across stages where possible, then focus observations and system performance checks where the crop is most exposed to yield and quality loss.",
              callout: "Choose irrigation around the crop\u2019s most sensitive stages and the source of water stress\u2014not around the convenience of the system alone."
            },
            {
              heading: "Water at a time that supports uptake without needless wetness",
              body: "The source identifies early morning, approximately 5 to 9 am, as the ideal watering period because temperatures are lower and plants are cool. It cautions against watering while the plant is still cooling down and there is no sun to dry water droplets. In very hot conditions, it allows consideration of watering around mid-afternoon if plants are under water stress, while advising growers to avoid wetting foliage where possible. Timing therefore depends on temperature, crop stress, system type, and the risk of prolonged leaf wetness. Use this timing guidance with root-zone moisture checks rather than applying water mechanically at the same hour in every season."
            },
            {
              heading: "Compare system performance, not labels",
              body: "Hand watering delivers water directly and can be adjusted for microclimates while bringing the grower close to plants for pest and disease observation. Its limitations include high labour, unequal distribution, shallow penetration, potential seedling damage at high pressure, foliar disease, and possible need for nearby water storage. Sprinklers can provide good soil moisture and a cooling microclimate, suit large or high-density areas and nurseries, and help leach excess salts, but they have high initial cost, can promote foliar disease and weeds, waste water on bare spots, require even spacing and maintenance, and are unsuitable for plastic-mulched gardens. Surface or furrow irrigation is common and simple with low capital cost but can cause waterlogging without drainage, uneven distribution, water waste, wet paths, and canal weeds. Drip or trickle irrigation offers uniform, efficient application, lower disease pressure, potential water and fertiliser efficiency, and lower labour than hand watering, but requires investment, design, maintenance, skilled operation, and clean water to prevent clogging. The source presents indicative efficiency bands of 40\u201360% for surface, 60\u201375% for sprinkler, and about 90% for drip systems."
            }
          ]
        },
        {
          id: "select-and-improve-a-system-with-field-evidence",
          title: "Select and improve a system with field evidence",
          duration: "35 min",
          kicker: "Ask the questions that make recommendations work",
          summary: "Use soil, terrain, water, crop, field size, technology, labour, cost, experience, and existing system performance to select or improve an irrigation method with the farmer.",
          outcomes: [
            "Gather the site, crop, water, and farmer evidence needed before recommending an irrigation system.",
            "Connect system selection to soil texture, slope, water quantity and quality, crop rooting, field size, mulch, and technology fit.",
            "Recommend realistic improvements that account for labour, financial capacity, maintenance, and farmer knowledge."
          ],
          sections: [
            {
              heading: "Start with a structured field and farmer inquiry",
              body: "The source directs advisors to observe which systems farmers already use, whether production is irrigated or rainfed, how frequently irrigation occurs, what farmers consider when irrigating, and what they consider when choosing a system. Build the inquiry around natural conditions\u2014soil type, slope and topography, water availability and source, and water quality\u2014then add crop type, field size, available technology, previous irrigation experience, required labour, and costs and benefits. Ask how many people work on the farm, what system they know, how long an irrigation task takes, and whether the current arrangement is limiting crop management. This produces a recommendation that respects both agronomy and the operating reality of the farm.",
              callout: "A system recommendation is credible only when it answers the farmer\u2019s water, land, labour, skill, and cost constraints together."
            },
            {
              heading: "Fit delivery method to soil, terrain, crop, and field design",
              body: "Soil texture, structure, and porosity influence whether water moves quickly, slowly, deeply, or laterally, so they should shape the preferred method and run time. Slope and topography raise practical questions about whether a field is flat or sloping, whether furrow or hand watering can be controlled, and how erosion or uneven distribution will be avoided. Water availability is seasonal and must be compared with crop demand, irrigation depth, and planned area. Crop roots also matter: a shallow-rooted leafy crop and a deeper-rooted tomato or cucurbit may not need the same delivery pattern. The source specifically notes that furrow or drip systems are recommended when plastic mulch is used, particularly in dry, hot periods. Treat field size as a scaling question rather than assuming one method suits 500 square metres, 1,000 square metres, and a hectare equally."
            },
            {
              heading: "Protect drip performance and match the recommendation to capacity",
              body: "Drip irrigation needs good-quality, clean water and a suitable design because clogged emitters can create uneven distribution. The source also highlights chloride as a water-quality concern for drip systems and presents concentration categories for interpreting potential crop injury; use local water testing and crop-specific tolerance guidance rather than assuming a source is safe. When recommending a system, be practical about financial capacity, seasonal water supply, labour, time, technology, maintenance knowledge, and the farmer\u2019s existing experience. A lower-cost method may be appropriate where it can be managed well, while a more efficient system may fail if it cannot be maintained or supplied with clean water. Use the last demonstration or field visit as evidence: describe the system, identify its limitation, and specify an improvement the farmer can realistically operate."
            }
          ]
        }
      ],
      assessment: {
        id: "irrigation-systems-check",
        title: "Irrigation-systems check",
        description: "Apply crop-stress, timing, system-performance, field, water, crop, labour, and cost evidence to choose and improve a vegetable irrigation system.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "is-1",
            prompt: "Why should irrigation performance be checked particularly carefully during flowering and fruiting?",
            options: [
              { id: "a", label: "Water stress at these stages can contribute to flower or fruit drop, poor set or development, quality defects, disease, and stunting in many vegetable crops." },
              { id: "b", label: "Crop water needs end once flowers are visible." },
              { id: "c", label: "Flooding and drought have no effect on yield or quality after vegetative growth." },
              { id: "d", label: "Only irrigation-system cost matters during reproductive crop stages." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source identifies flowering and fruiting as critical water-stress stages and links drought or flood stress with flower and fruit loss, defects, disease, and reduced growth.", incorrect: "Monitor water delivery closely during flowering and fruiting because both drought and flooding can cause flower or fruit loss, quality problems, disease, and lower growth." }
          },
          {
            id: "is-2",
            prompt: "What is the most generally suitable timing practice in the source for watering vegetable crops?",
            options: [
              { id: "a", label: "Water early morning when temperature is lower and plants are cool, then adapt in hot stress conditions while avoiding unnecessary foliage wetness." },
              { id: "b", label: "Always water at night while leaves remain wet because drying is unnecessary." },
              { id: "c", label: "Always water only at the hottest hour, regardless of crop stress or system type." },
              { id: "d", label: "Ignore temperature, leaf wetness, crop stress, and season when scheduling water." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source recommends early-morning watering, cautions against prolonged wet droplets, and allows limited hot-season adjustment when plants face water stress.", incorrect: "Use early morning as the normal starting point, then adapt to heat and stress while avoiding unnecessary leaf wetness and checking root-zone moisture." }
          },
          {
            id: "is-3",
            prompt: "Which system comparison is accurate according to the source?",
            options: [
              { id: "a", label: "Drip is highly efficient and can reduce disease pressure but needs investment, suitable design, maintenance, and clean water; surface irrigation is low-capital but can waste water and waterlog without drainage." },
              { id: "b", label: "Surface irrigation is always the most efficient method and never needs drainage." },
              { id: "c", label: "Sprinklers cannot be used in nurseries and never affect foliar disease or weeds." },
              { id: "d", label: "Hand watering always delivers equal deep water with no labour requirement or foliar-disease risk." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source contrasts drip efficiency and maintenance requirements with surface irrigation\u2019s simplicity, low capital needs, drainage risks, and greater water waste.", incorrect: "Compare delivery, distribution, disease, weeds, drainage, cost, labour, maintenance, and water quality. No irrigation system is automatically suitable in every field." }
          },
          {
            id: "is-4",
            prompt: "Which evidence set should an advisor collect before recommending an irrigation system?",
            options: [
              { id: "a", label: "Soil, slope, water quantity and quality, crop and rooting pattern, field size, mulch or planting design, technology, farmer experience, labour, financial capacity, and current system performance." },
              { id: "b", label: "Only the brand name of the nearest irrigation kit." },
              { id: "c", label: "Only crop price, while ignoring land, water, labour, system maintenance, and farmer capacity." },
              { id: "d", label: "Only system efficiency figures, without discussing whether clean water, training, or maintenance are available." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source requires natural conditions, crop and field size, technology, prior experience, labour, and cost-benefit evidence before selecting a system.", incorrect: "A practical recommendation combines site conditions, crop and design needs, water supply and quality, farmer experience, labour, maintenance capacity, technology, and cost-benefit evidence." }
          }
        ]
      }
    },
    {
      id: "drip-irrigation-system",
      index: 25,
      title: "Drip irrigation system",
      eyebrow: "Module 25",
      description: "Plan, install, control, inspect, and maintain a drip system that delivers uniform water to the root zone without clogging, leakage, or avoidable pressure loss.",
      lessons: [
        {
          id: "plan-a-drip-system-around-field-demand",
          title: "Plan a drip system around field demand",
          duration: "39 min",
          kicker: "Design for uniformity before buying components",
          summary: "Evaluate drip irrigation\u2019s fit, benefits, constraints, capacity, field layout, delivery method, equipment, and component functions before installation begins.",
          outcomes: [
            "Explain how drip applies water and the conditions that make its root-zone delivery reliable.",
            "Plan a system from crop, soil, slope, bed, water demand, pump capacity, water quality, and layout evidence.",
            "Identify the essential components and their role in safe, uniform, controllable drip operation."
          ],
          sections: [
            {
              heading: "Use drip for controlled root-zone delivery\u2014not as an automatic solution",
              body: "The source defines drip irrigation as slow, direct application of small quantities of water to soil through micro-emitters. It describes more than 90 percent water efficiency, controllable release through valves, reduced runoff and evaporation, lower nutrient leaching, labour savings, water-air balance around the crop, and avoidance of foliar disease. These benefits depend on design and operation. The same source notes high initial cost, high maintenance needs, higher skills and technology requirements, the need for clean water, uneven distribution when emitters clog, and the need for a suitable design. Drip becomes efficient only when water quality, pressure, layout, emitter condition, and maintenance remain under control.",
              callout: "Drip efficiency is earned through uniform delivery. A clogged, leaking, or poorly designed system can transfer water stress into hidden parts of the field."
            },
            {
              heading: "Plan capacity, zones, and delivery before installing",
              body: "Start with a rough field sketch, the crop and its stage-specific water needs, soil type, slope, planned beds, and irrigation layout. Each drip tube should serve an area with similar water needs, and mainline length must match available pressure. If pump delivery is uncertain, the source recommends timing the water volume released in one minute, multiplying by sixty for hourly capacity, and designing around 80 percent of that maximum capacity. Select emitters, tape, line, or micro-sprinkler heads by crop, soil, pressure, row design, durability, and management capacity. Estimate every emitter\u2019s flow rate and total demand so the pump and zone design can supply it without starving distant lines."
            },
            {
              heading: "Specify the system parts and their functions",
              body: "The source lists pressure gauge and regulator, pump or gravity tank, drip lines or tapes, flush ends or end caps, bypass valve, fittings, pipes, filter, and tees as core equipment. A valve starts or stops flow; backflow control protects a shared household water source; a regulator reduces excessive pressure and holds it constant; and adaptors connect differing pipe and fitting sizes. Filtration is the system\u2019s protective core because suspended solids can shorten line life, block lines, create uneven growth, reduce yield, and stress plants. The source matches sand or gravel filters to dirty surface water, disc filters to medium-quality water such as wells or ponds, and screen filters to higher-quality water such as wells or springs. A pressure gauge monitors performance, an air valve reduces pressure fluctuations, and an injector introduces approved nutrients or maintenance products."
            }
          ]
        },
        {
          id: "install-monitor-and-maintain-uniform-drip-delivery",
          title: "Install, monitor, and maintain uniform drip delivery",
          duration: "36 min",
          kicker: "Prevent clogging before it becomes crop stress",
          summary: "Install a drip system in a logical sequence, verify wetting and pressure, then prevent blockage and leaks through filtration, flushing, inspection, and safe maintenance procedures.",
          outcomes: [
            "Install, test, flush, and close a drip system while protecting filters, lines, emitters, and uniform flow.",
            "Differentiate drip tape and drip line and use emitters, end caps, gauges, air valves, and injectors correctly.",
            "Use prevention-focused maintenance to detect clogs, pressure loss, leaks, and uneven wetting before crop performance declines."
          ],
          sections: [
            {
              heading: "Install, test, and observe the system as a whole",
              body: "For a small gravity system, the source sequence is to prepare raised beds; create a suitable tank head structure; fit an outlet and water filter; connect the mainline; lay drip lines; trial run with the open line end to inspect emitters and flush dirt; then lock the ends. After installation, open line ends periodically to flush debris, check distribution uniformity, repair leaks, and inspect soil moisture at points across the lines. Monitor irrigation time, moisture, bed wetting, and depth of penetration, then use field evidence to adjust frequency and flow. Close tape by folding and locking the end; use an end cap to close a drip tape or tube system. Drip tape is thin-walled and lies flat when unpressurised, while drip line is thicker, more durable, and longer lived. Emitters determine how quickly water enters soil, so their condition directly affects crop uniformity.",
              callout: "Do not judge a drip system by a wet inlet. Verify moisture and emitter flow at the far ends of lines and across contrasting parts of the field."
            },
            {
              heading: "Prevent the causes of blockage and leakage",
              body: "The source identifies silt or clay, calcium or magnesium precipitates, and algae or bacteria as main causes of blocked emitters. It identifies animals, farm equipment, and workers as common causes of leaking drip lines. Flushing removes accumulated debris and pollutants; the source suggests monthly flushing or more often when water quality is poor. Filters remove suspended solids and need regular cleaning. Check dripper flow at least weekly, verify that water reaches the ends of all drip lines, inspect for physical damage, and repair leaks before unequal irrigation becomes uneven crop growth."
            },
            {
              heading: "Control pressure and use maintenance treatments safely",
              body: "System pressure should be checked at the end of a drip line with a hand pressure gauge; the source gives a working range of 8 to 15 PSI, but the installed design and manufacturer requirements remain the operating reference. Air valves reduce pressure fluctuation, while regulators help maintain constant pressure. The source also describes acid treatment to reduce low-solubility salt clogging and chlorination to control microorganisms. These are specialist maintenance actions: follow local regulations, product labels, safety procedures, water-source requirements, and equipment supplier instructions rather than treating source quantities as universal recipes. Keep a maintenance record of filter cleaning, flushing, pressure, line-end flow, repairs, and soil wetting."
            }
          ]
        }
      ],
      assessment: {
        id: "drip-irrigation-system-check",
        title: "Drip-irrigation-system check",
        description: "Apply drip-system design, component, installation, distribution, pressure, filtration, flushing, and maintenance principles to a practical irrigation decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "di-1",
            prompt: "What makes drip irrigation a managed system rather than an automatic water-saving solution?",
            options: [
              { id: "a", label: "Its efficiency depends on appropriate design, clean and filtered water, pressure control, functioning emitters, uniform distribution, and regular maintenance." },
              { id: "b", label: "Once installed, a drip line cannot clog, leak, or deliver uneven water." },
              { id: "c", label: "Drip is suitable only when every field has unlimited investment and skilled labour." },
              { id: "d", label: "Drip efficiency is determined only by the colour of the tape." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source pairs drip\u2019s efficiency and root-zone benefits with design, water-quality, clogging, maintenance, skill, and cost requirements.", incorrect: "Drip systems need ongoing control. Design, filtration, clean water, pressure, emitter condition, leak repair, and maintenance determine whether water is delivered uniformly." }
          },
          {
            id: "di-2",
            prompt: "Why should a drip-system plan group an area with similar water needs and be designed below maximum pump capacity?",
            options: [
              { id: "a", label: "To match zones to crop demand and preserve sufficient pressure and flow for emitters across the operating area." },
              { id: "b", label: "To force all crops and soil types to receive exactly the same water regardless of need." },
              { id: "c", label: "To avoid measuring pump delivery, emitter flow, crop stage, soil, slope, or layout." },
              { id: "d", label: "To make distant drip lines receive less water than near lines." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source links zoning and planning below pump maximum with reliable flow and pressure for areas that share water demand.", incorrect: "Plan zones around similar crop water needs and verify pump capacity and emitter demand so pressure and flow remain adequate throughout each operating area." }
          },
          {
            id: "di-3",
            prompt: "Which filter selection most closely follows the source guidance?",
            options: [
              { id: "a", label: "Use sand or gravel filtration for dirty surface water, disc filtration for medium-quality well or pond water, and screen filtration for higher-quality water." },
              { id: "b", label: "Use no filtration because debris cannot block drip emitters." },
              { id: "c", label: "Use the same unmaintained filter for every water source regardless of solids or water quality." },
              { id: "d", label: "Remove filtration to increase the quantity of particles reaching the emitters." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source matches filter types with water quality because filtration protects line life, emitter flow, plant uniformity, and yield.", incorrect: "Choose filtration from water quality and clean filters regularly. Without it, solids can block lines and create uneven water, plant stress, and yield loss." }
          },
          {
            id: "di-4",
            prompt: "Which maintenance routine best protects drip uniformity?",
            options: [
              { id: "a", label: "Flush line ends on a planned schedule, clean filters, monitor pressure and flow at line ends, inspect soil wetting and emitters, and repair leaks or physical damage promptly." },
              { id: "b", label: "Wait until a crop section dies before checking filters, pressure, line ends, or leaks." },
              { id: "c", label: "Treat chemical maintenance rates as universal without following local safety, label, or equipment instructions." },
              { id: "d", label: "Check only the inlet and assume distant emitters receive the same water." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source emphasises prevention through flushing, filtration, pressure and flow checks, wetting observation, and fast repair before nonuniformity affects the crop.", incorrect: "Use prevention-first maintenance: flush and filter, check pressure and far-line flow, observe soil wetting, inspect emitters and damage, and repair leaks before crop stress develops." }
          }
        ]
      }
    },
    {
      id: "vegetable-fertilisation",
      index: 26,
      title: "Fertilisation of vegetables",
      eyebrow: "Module 26",
      description: "Build a soil- and crop-grounded fertilisation plan using nutrient uptake, the 4Rs, suitable nutrient sources, effective placement, and economically responsible decisions.",
      lessons: [
        {
          id: "build-a-4r-plan-from-soil-and-crop-demand",
          title: "Build a 4R plan from soil and crop demand",
          duration: "39 min",
          kicker: "Start with the limiting nutrient and the living soil",
          summary: "Interpret physical, biological, and chemical soil conditions; relate nutrient supply to crop uptake and removal; and use the 4Rs to make nutrient decisions more efficient.",
          outcomes: [
            "Explain how soil condition, nutrient availability, losses, fixation, and antagonism affect fertiliser response.",
            "Use soil testing, crop uptake, crop removal, residues, and crop stage to establish nutrient demand.",
            "Apply the right source, rate, time, and place as an integrated plan rather than a fixed fertiliser recipe."
          ],
          sections: [
            {
              heading: "Treat soil condition as the starting point for fertilisation",
              body: "The source presents soil as the main factor in production and groups its relevant properties into physical conditions such as compaction, structure, and water availability; biological conditions such as organic matter and soil life; and chemical conditions such as nutrient availability, salinity, and acidity. Fertiliser response can be limited by low soil nutrient supply, Liebig\u2019s law of the minimum, nutrient antagonism, nutrient fixation, and losses through volatilisation, leaching, and runoff. Liebig\u2019s law means the limiting factor constrains potential yield: adding more of another nutrient does not remove that limit. Antagonism is competition in nutrient uptake; the source illustrates that high nitrogen can inhibit copper, potassium, and boron uptake. Diagnose the soil constraint before increasing a fertiliser input.",
              callout: "A fertiliser plan cannot compensate indefinitely for compacted, poorly aerated, saline, acidic, or biologically inactive soil. Correct the yield-limiting factor first."
            },
            {
              heading: "Calculate demand from soil supply, crop removal, and growth stage",
              body: "Plants require macronutrients and micronutrients, while structural elements are also acquired from air. The source frames crop nutrient uptake against crop removal and crop residue: the marketable product removes nutrients from the field, while debris and unmarketable plant parts may remain. Apply at least enough to replace what the crop removes only after accounting for the nutrient already available from soil, residues, and other sources. Soil NPK testing checks nutrient status, and pH testing helps interpret nutrient availability. The tomato example reinforces that total uptake is not enough\u2014advisors should examine the uptake pattern across the crop cycle and identify which element is needed most at each stage. The source uses the nitrogen-to-potassium balance as an example, with relatively higher nitrogen emphasis in vegetative growth and relatively lower N/K ratio in generative growth. Use crop guides and local validation instead of transferring one crop\u2019s figures to every crop or field."
            },
            {
              heading: "Use the four rights to turn evidence into a fertilisation plan",
              body: "The source\u2019s 4Rs are right source, right rate, right time, and right place. A right source supplies the nutrient form the crop and soil need; a right rate reflects crop demand, removal, soil supply, and realistic efficiency; a right time makes nutrients available when the crop needs them; and a right place positions nutrients where roots can take them up. Fertiliser rates in crop guides are nutrient requirements rather than universal product weights, so advisors must read fertiliser labels and convert nutrient content carefully. The source\u2019s examples and schedules must be adapted to plant population, crop stage, soil test results, weather, root condition, irrigation, and local technical advice. This converts fertilisation from a purchase decision into a monitored nutrient-management decision."
            }
          ]
        },
        {
          id: "select-sources-and-place-nutrients-effectively",
          title: "Select sources and place nutrients effectively",
          duration: "37 min",
          kicker: "Deliver nutrients where and when roots can use them",
          summary: "Compare organic and inorganic sources, interpret fertiliser labels, select a safe application method, and combine sources into a financially responsible field plan.",
          outcomes: [
            "Compare organic and inorganic nutrient sources by nutrient certainty, release, soil-conditioning value, risk, and operational fit.",
            "Interpret inorganic fertiliser labels and distinguish nutrient analysis from fertiliser product weight.",
            "Match broadcasting, band, basal, side-dress, foliar, fertigation, drenching, and trenching methods to field conditions and the 4Rs."
          ],
          sections: [
            {
              heading: "Choose sources for both nutrient supply and soil function",
              body: "The source distinguishes organic or indigenous nutrient supplies, including compost and farmyard manure, from inorganic fertilisers. Organic sources can supply trace elements and act as both fertiliser and soil conditioner, but may have limited availability, uncertain composition, possible contaminants, pathogen or weed-seed risks, high volume requirements, and slow release. Inorganic materials such as urea, DAP, and MOP are concentrated, have known nutrient content, and act quickly, but can be costly, do not directly provide food for soil organisms and earthworms, and carry higher leaching and volatilisation risk. Use the source mix that matches verified soil supply, crop demand, financial capacity, organic-material quality, timing, and a plan to improve soil function rather than treating organic and inorganic options as interchangeable.",
              callout: "The source of a nutrient changes the timing, placement, risk, and soil effects of the recommendation. Compare its full operating consequences\u2014not only its price per bag."
            },
            {
              heading: "Read fertiliser labels as nutrient analysis, not product names",
              body: "Inorganic fertilisers differ in analysis and nutrient concentration, so equal product weights do not provide equal nutrients. The source uses labels such as 13-13-21 plus trace elements to reinforce that the figures refer to nitrogen, phosphorus expressed as P2O5, potassium expressed as K2O, and included trace elements. A recommendation must distinguish the nutrient requirement from the weight of a specific fertiliser product and consider the product\u2019s nutrient balance, crop stage, and soil test evidence. Avoid correcting a perceived deficiency by repeatedly adding one nutrient without checking antagonism, existing supply, placement, moisture, pH, root health, or possible losses."
            },
            {
              heading: "Match application method to timing, root access, and field conditions",
              body: "The source identifies broadcast, band, basal, side-dress, foliar, fertigation, drenching, and trenching as application approaches. Basal and band placement can position nutrients during establishment, while localised side-dressing responds after planting or transplanting. Foliar and fertigation methods require close attention to product suitability, concentration, timing, water quality, and crop safety; drenching must meet the 4Rs; and trenching can place organic material in the planting area. Mulch, plant stage, root depth, irrigation system, soil moisture, and access all affect the suitable method. Match crop demand with nutrients available in soil, organic fertiliser, and inorganic fertiliser, then improve efficiency through correct placement, solved soil constraints, good root growth, and the four rights. Record the plan and revise it from field response and financial return."
            }
          ]
        }
      ],
      assessment: {
        id: "vegetable-fertilisation-check",
        title: "Vegetable-fertilisation check",
        description: "Apply soil diagnosis, crop uptake, nutrient sources, label interpretation, application methods, and the 4Rs to an efficient vegetable-fertilisation decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "fv-1",
            prompt: "A tomato field has low potassium, but the grower wants to add only more nitrogen. What does the source\u2019s limiting-factor principle suggest?",
            options: [
              { id: "a", label: "Address the potassium limitation first because adding more nitrogen will not remove the yield constraint created by low potassium." },
              { id: "b", label: "Add nitrogen indefinitely because one nutrient always corrects every other nutrient shortage." },
              { id: "c", label: "Ignore soil testing because nutrient availability cannot affect yield." },
              { id: "d", label: "Apply the same fertiliser rate without considering soil, crop, stage, or limiting factors." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Liebig\u2019s limiting-factor principle means the constraining nutrient must be addressed before additional non-limiting inputs can raise yield.", incorrect: "Identify the limiting factor first. More of a different nutrient does not remove a yield constraint caused by inadequate potassium or another limiting condition." }
          },
          {
            id: "fv-2",
            prompt: "Which evidence best establishes a crop\u2019s fertiliser demand?",
            options: [
              { id: "a", label: "Soil nutrient and pH tests, crop uptake and removal, residues, crop stage, plant population, root and soil condition, and local crop guidance." },
              { id: "b", label: "Only the brand name of a fertiliser previously used by a neighbour." },
              { id: "c", label: "Only the total product weight applied last season, without knowing nutrient analysis or crop removal." },
              { id: "d", label: "Only leaf colour, while ignoring soil supply, pH, root condition, and crop stage." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects soil testing, pH, crop uptake, removal, residues, stage, and crop demand to effective nutrient planning.", incorrect: "Build demand from soil supply and availability, crop uptake and removal, residues, crop stage, plant population, root-zone conditions, and appropriate local crop guidance." }
          },
          {
            id: "fv-3",
            prompt: "How should an advisor interpret an inorganic fertiliser label such as 13-13-21 plus trace elements?",
            options: [
              { id: "a", label: "As an analysis of nitrogen, phosphorus expressed as P2O5, potassium expressed as K2O, plus trace elements\u2014not as a guarantee that every bag weight supplies the same nutrient amount as another product." },
              { id: "b", label: "As a statement that the product contains identical amounts of every possible plant nutrient." },
              { id: "c", label: "As proof that the product will solve soil compaction, salinity, acidity, and poor drainage without other management." },
              { id: "d", label: "As a reason to ignore product nutrient concentration, crop stage, and soil test results." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Product labels describe nutrient analysis. Convert a crop nutrient need into the relevant product amount while checking balance, stage, and soil evidence.", incorrect: "Read fertiliser analysis precisely. Nutrient content differs among products, so equal bag weights are not equal nutrient supplies." }
          },
          {
            id: "fv-4",
            prompt: "Which fertilisation plan best applies the 4Rs?",
            options: [
              { id: "a", label: "Choose verified organic and/or inorganic sources, calculate the rate from soil supply and crop demand, time delivery around crop uptake, and place nutrients where active roots can access them using a crop-safe method." },
              { id: "b", label: "Apply a single product at the same rate, time, and location to every crop regardless of soil, stage, roots, or irrigation." },
              { id: "c", label: "Broadcast all materials during heavy runoff risk because placement and timing do not matter." },
              { id: "d", label: "Use only price to choose a source and never inspect composition, quality, losses, or soil effects." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The right source, rate, time, and place connect soil and crop evidence with nutrient efficiency and crop-safe application.", incorrect: "The 4Rs require the correct source, rate, time, and place. Match each to soil supply, crop demand, root access, field conditions, and a safe application method." }
          }
        ]
      }
    },
    {
      id: "field-care-and-maintenance",
      index: 27,
      title: "Field care and maintenance of vegetable crops",
      eyebrow: "Module 27",
      description: "Maintain crop structure, canopy health, fruit set, and market quality through timely support, pruning, training, pollination management, and fruit protection.",
      lessons: [
        {
          id: "maintain-crop-structure-and-canopy-health",
          title: "Maintain crop structure and canopy health",
          duration: "38 min",
          kicker: "Support, shape, and sanitise the crop before stress escalates",
          summary: "Use crop-timed trellising, pruning, and vine or branch training to protect plants from wind and ground contact while improving light, airflow, access, and disease management.",
          outcomes: [
            "Select a timely, strong, crop-appropriate support system that fits growth habit and field conditions.",
            "Prune for plant size, health, branching, fruit quality, light, air, and manageable crop operations.",
            "Train vines and tie branches to protect crop structure, field access, and plant health without creating new disease risks."
          ],
          sections: [
            {
              heading: "Install crop support before it becomes a rescue operation",
              body: "The source defines a trellis as a light wooden or metal framework that supports shrub and climbing vegetables. It notes that trellising has already been addressed in the field-preparation module, then adds timing guidance for maintenance. Cucurbits and legumes are best supplied with a trellis before transplanting so they have a ready vertical crawling area and do not experience stress from late vine training after crawling on the ground. Solanaceous crops can be trellised soon after transplanting, with the source recommending rapid installation within 7 to 14 days to support growth, protect against wind, and avoid disturbing flowers later. Strong materials, suitable pole distance and height, secure posts, and practical net, string, bamboo, or wire systems are essential. Close pole spacing may improve support in windy or monsoon conditions. A good trellis supports field work, improves light and air movement, keeps fruit off soil, aids monitoring, and simplifies harvest and pruning.",
              callout: "Support systems are preventive crop care. Put them in place around crop growth habit and weather risk before vines, branches, flowers, or fruit become vulnerable."
            },
            {
              heading: "Prune to balance growth, health, and access",
              body: "The source describes pruning as trimming or cutting dead plant parts or new shoots to encourage lateral branching. Its purposes include controlling plant size, avoiding disease spread, encouraging productive branching, improving fruit size and quality, simplifying crop management, and improving light and air circulation within plants. Examples include top pruning to stimulate branching, removing diseased plant parts, and removing leaves or branches below early flower or fruit clusters in eggplant. These examples illustrate a principle rather than a universal pattern: prune for a documented crop purpose, plant stage, and field condition. Avoid unnecessary removal that reduces crop capacity or exposes plants to avoidable stress."
            },
            {
              heading: "Keep pruning and training clean, timely, and safe",
              body: "The source instructs growers to use clean, sharp scissors, carry a collecting pail, and dispose of pruned material away from the field\u2014especially diseased material. Avoid pruning in wet conditions because cuts can become conducive entry points for fungal and bacterial infection. Begin vine training or branch tying promptly, within two weeks after transplanting where needed, and continue as crop growth requires. Bamboo clips can hold vines in the right crawling area during strong wind. Proper training directs branches, keeps them off the ground, secures plants, and clears alleys or canals. Use tools and materials that hold the plant without constricting, breaking, or damaging tender tissue, and revisit supports as plant weight increases."
            }
          ]
        },
        {
          id: "protect-pollination-fruit-set-and-market-quality",
          title: "Protect pollination, fruit set, and market quality",
          duration: "35 min",
          kicker: "Secure fruit set before protecting fruit finish",
          summary: "Assess pollination risks, use manual pollination only when appropriate, maintain conditions that support fruit set, and use fruit support to protect clean, saleable produce.",
          outcomes: [
            "Distinguish natural and artificial pollination and identify when crop families require different management.",
            "Diagnose common causes of poor pollination, fruit abortion, and deformation before intervening.",
            "Use careful manual pollination and fruit support practices to improve fruit set, cleanliness, and market quality."
          ],
          sections: [
            {
              heading: "Match pollination management to crop biology and field conditions",
              body: "Pollination is transfer of pollen from the anther of a male flower to the stigma of a female flower. The source contrasts natural pollination by insects or wind with artificial pollination by human intervention. Most solanaceous crops are primarily self-pollinated and do not normally require manual pollination; when fruit abortion occurs, the source directs attention to heat stress, drought, irrigation, and soil moisture during flowering and fruiting. Cucurbits are more dependent on cross-pollination and may need manual support when male flowers are scarce, fruit set is low, or fruits become deformed. Do not treat every poor fruit as a pollination problem\u2014first observe crop family, flower production, water status, temperature, plant density, and pest or disease condition.",
              callout: "Before hand pollination, diagnose the cause of poor set. Water stress, heat, crop density, poor pollinator activity, and nutrition can each reduce fruit quality or set."
            },
            {
              heading: "Use manual pollination carefully when it is justified",
              body: "For artificial pollination, the source describes an early-morning procedure: collect an open male flower, remove petals to expose mature anthers and pollen, identify a yellowish closed female flower, and brush pollen onto the receptive stigma. This procedure is relevant to crop and field situations where manual pollination is justified, particularly cross-pollinated cucurbits. Work gently and use clean hands or tools to avoid damaging flowers or transferring disease. Record the crop, date, flower condition, weather, and field location so fruit-set results can be compared with the suspected pollination limitation rather than relying on memory."
            },
            {
              heading: "Protect fruit quality from set through harvest",
              body: "The source links insufficient pollination with deformed fruit. It identifies low insect activity, temperature extremes, insufficient male flowers, crop density that prevents pollinator movement, and excessive nitrogen as potential causes of pollination failure or deformation. Excess nitrogen can maintain vegetative growth and interfere with potassium uptake needed in flowering and fruiting. Fruit support then protects developing fruit from soil contact. The source encourages practical, creative support materials that keep fruit clean and blemish-free because clean, high-quality fruits command better market value. Combine fruit support with trellising, canopy care, soil-moisture management, and timely harvest so quality gains are preserved beyond pollination."
            }
          ]
        }
      ],
      assessment: {
        id: "field-care-and-maintenance-check",
        title: "Field-care and maintenance check",
        description: "Apply crop-support, pruning, training, pollination, fruit-set, and fruit-protection principles to a practical vegetable field-care decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "fc-1",
            prompt: "Why does the source recommend preparing a trellis before transplanting for cucurbits and legumes?",
            options: [
              { id: "a", label: "It gives vines a ready crawling area and avoids the stress and disruption that can occur when support is installed after vines have spread on the ground." },
              { id: "b", label: "Trellises are only decorative and do not affect crop support, access, fruit contact, or field work." },
              { id: "c", label: "It allows growers to delay all crop observations until harvest." },
              { id: "d", label: "It removes the need to consider wind, plant growth habit, pole strength, or material condition." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Early support provides a vertical growth area and avoids late-training stress, while supporting field access and crop protection.", incorrect: "Install support around crop growth habit before vines crawl on the ground. Late installation can stress plants and complicate training, flowers, and field operations." }
          },
          {
            id: "fc-2",
            prompt: "Which pruning practice best follows the source hygiene guidance?",
            options: [
              { id: "a", label: "Use clean, sharp tools; collect and remove pruned material from the field; avoid wet-condition pruning; and keep diseased material away from crop areas." },
              { id: "b", label: "Prune with blunt dirty tools during wet weather and leave diseased cuttings under plants." },
              { id: "c", label: "Remove plant parts at random without considering disease, crop purpose, growth stage, or canopy condition." },
              { id: "d", label: "Delay all training until heavy vines block alleys and irrigation canals." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Clean sharp tools, field sanitation, and dry-condition timing reduce disease risk while preserving pruning\u2019s crop-management benefits.", incorrect: "Pruning creates potential infection sites. Keep tools clean and sharp, collect and remove diseased material, and avoid wet conditions that favour fungal and bacterial infection." }
          },
          {
            id: "fc-3",
            prompt: "A cucurbit block has low fruit set and many deformed fruits. Which sequence is most defensible before relying on manual pollination?",
            options: [
              { id: "a", label: "Check flower availability, pollinator activity, temperature, irrigation and soil moisture, crop density, and nutrition; then use careful early-morning hand pollination if a pollination limitation remains likely." },
              { id: "b", label: "Assume every deformed fruit is caused only by insects and increase nitrogen immediately." },
              { id: "c", label: "Ignore water stress, heat, male-flower supply, crop density, and nutrient balance because they cannot affect fruit set." },
              { id: "d", label: "Hand-pollinate all crops at any time of day without checking crop family or flower condition." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source lists multiple pollination and fruit-set constraints; diagnose them first, then use careful crop-appropriate manual pollination if justified.", incorrect: "Poor set and deformed fruit can arise from several interacting causes. Assess crop biology, flowers, pollinators, temperature, water, density, and nutrition before intervening." }
          },
          {
            id: "fc-4",
            prompt: "What is the principal field-care value of fruit support?",
            options: [
              { id: "a", label: "It keeps fruit off the ground so it remains cleaner and less blemished, supporting higher market quality alongside crop support and canopy care." },
              { id: "b", label: "It replaces the need for pollination, irrigation, plant support, or crop monitoring." },
              { id: "c", label: "It intentionally increases fruit contact with wet soil." },
              { id: "d", label: "It is only useful after fruit has already become damaged." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Fruit support prevents ground contact and helps deliver clean, blemish-free, marketable produce.", incorrect: "Use fruit support to protect developing fruit from soil contact and preserve clean, high-quality produce; it complements rather than replaces broader crop care." }
          }
        ]
      }
    },
    {
      id: "harvesting-and-post-harvest-handling",
      index: 28,
      title: "Harvesting and post-harvest handling",
      eyebrow: "Module 28",
      description: "Protect vegetable value from harvest through handling by choosing the right maturity, time, method, cooling and sorting sequence, and food-safety safeguards.",
      lessons: [
        {
          id: "harvest-at-market-ready-maturity-without-damage",
          title: "Harvest at market-ready maturity without damage",
          duration: "38 min",
          kicker: "Harvest quality is decided before the produce reaches a container",
          summary: "Choose the right age, time, and method for harvest, then protect produce from physical injury, heat, soil contact, and contamination in the field.",
          outcomes: [
            "Distinguish physiological maturity, commercial maturity, and market acceptability when setting a harvest decision.",
            "Choose a crop- and weather-appropriate harvest time that manages field heat, water status, and spoilage risk.",
            "Use tools, containers, and careful handling practices that prevent injury, contamination, and quality loss."
          ],
          sections: [
            {
              heading: "Set harvest age from maturity and market purpose",
              body: "The source frames harvesting around four linked decisions: right age, right time, right way of harvesting, and right post-harvest handling. Harvest maturity is critical because too-young and too-old produce does not keep long. Physiological maturity means the plant has completed natural growth and development and may continue to develop after harvest; commercial maturity reflects the stage a buyer wants for a specific purpose. Market acceptability can differ by locality, crop use, colour, size, and consumer preference. Use maturity or harvest indices\u2014such as crop stage, days after planting, marketable size, colour, fullness, gloss, leaf condition, or crop-specific indicators\u2014to define a repeatable standard, then verify it with the target market, variety, purpose, and delivery plan.",
              callout: "Maturity is not one fixed date. Align crop development with the market specification, intended use, shelf-life requirement, and transport path before harvesting starts."
            },
            {
              heading: "Choose harvest time around heat, moisture, and crop type",
              body: "The source recommends harvesting during cooler parts of the day to reduce heat loading, while noting that plants can be brittle in early morning and must be handled carefully. It advises against harvesting during or immediately after rain to reduce spoilage risk. It presents early morning as useful for fruit vegetables to minimise field heat and late afternoon as useful for leafy vegetables because daytime photosynthesis can increase sugars and slow yellowing. Harvest planning also connects with field water status for many fruit-bearing crops, crop-specific guidance, weather, labour, transport, and the next cooling or market step."
            },
            {
              heading: "Harvest and collect without creating hidden losses",
              body: "Use sharp, clean tools and small collection containers where appropriate. Avoid pulling fruit when cutting is required, avoid damage at the peduncle, and use scissors or knives where they protect the crop and worker. Protect harvested produce with liners where they prevent abrasion from rough surfaces, and use clean food-grade containers such as plastic crates. Avoid dropping or throwing produce into containers, dragging containers, exposing produce to sunlight, or leaving it in contact with soil. Do not sit or stand on harvested vegetables. These details matter because physical injuries become entry points for spoilage and shorten shelf life."
            }
          ]
        },
        {
          id: "run-a-safe-post-harvest-loss-control-chain",
          title: "Run a safe post-harvest loss-control chain",
          duration: "37 min",
          kicker: "Move from field heat to market quality with control points",
          summary: "Use cleaning, curing, cooling, sorting, grading, storage, handling, and food-safety safeguards to reduce loss and preserve saleable produce.",
          outcomes: [
            "Sequence post-harvest handling from collection through cleaning, curing or cooling, sorting, grading, and market preparation.",
            "Choose handling and cooling practices that fit commodity sensitivity and prevent cross-contamination or deterioration.",
            "Apply food-safety safeguards around manure, water, pesticide intervals, soil contact, equipment, and approved treatments."
          ],
          sections: [
            {
              heading: "Build a handling chain that removes field hazards early",
              body: "The source defines post-harvest as beginning where production ends and identifies its purpose as reducing losses, maintaining saleable quality, extending shelf life, and protecting farm income. Use containers to collect harvest for cleaning and sorting. Cleaning can remove adhering soil and debris, remove damaged leaves, trim crop-specific stems, or use a clean soft cloth on suitable commodities. Curing is relevant for products such as onion, garlic, and potatoes; it uses warm, well-ventilated conditions so outer layers dry and harden. Sorting separates damaged or poor-quality produce from sound produce to avoid cross-contamination and early deterioration. Grading then classifies sound produce into defined quality, size, maturity, or market classes. Sorting removes risk; grading matches saleable produce to a market standard.",
              callout: "Post-harvest loss control begins at collection. Every delay in shade, cleaning, sorting, or safe separation can turn a small field injury into a larger quality or contamination problem."
            },
            {
              heading: "Remove field heat without damaging water-sensitive crops",
              body: "Post-harvest cooling can remove field heat and preserve quality, but the source treats it as crop-dependent. Hydro-cooling is a rapid method for commodities that tolerate wet conditions; some crops are sensitive to post-harvest water and can rot if soaked, so they require another cooling approach. The source presents improvised options such as charcoal coolers and zero-energy cooling chambers. Select cooling from commodity sensitivity, field temperature, expected holding time, available water quality, sanitation, packaging, and local infrastructure. Once cooling is used, protect the temperature benefit through shade, clean handling, suitable packaging, timely transport, and avoidance of repeated heat exposure."
            },
            {
              heading: "Keep food safety inside the post-harvest plan",
              body: "The source directs growers not to apply raw dairy or chicken manure in produce areas, to clean equipment used for manure before another area, not to use livestock-affected farm-pond water, to observe pesticide pre-harvest intervals, and not to lay harvested produce directly on soil\u2014especially where manure is scattered or animals graze. It also presents food-grade and plant-extract treatment examples. Treat these as context-specific options, not universal recipes: use only approved treatments under local food-safety rules, verified commodity suitability, safe water, sanitation, and buyer requirements. Protect clean tools, containers, water, surfaces, separation of damaged produce, and traceable harvest practices before adding any treatment."
            }
          ]
        }
      ],
      assessment: {
        id: "harvesting-and-post-harvest-handling-check",
        title: "Harvesting and post-harvest handling check",
        description: "Apply maturity, timing, field handling, cooling, sorting, food-safety, and post-harvest loss-control principles to a vegetable market decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "ph-1",
            prompt: "What is the most defensible basis for setting a vegetable harvest standard?",
            options: [
              { id: "a", label: "Use maturity indices together with crop purpose, variety, market preference, intended use, shelf-life needs, and delivery plan." },
              { id: "b", label: "Harvest every crop on the same calendar day regardless of maturity, buyer preference, or intended market." },
              { id: "c", label: "Harvest only when every crop reaches the same colour because commercial maturity never varies by market." },
              { id: "d", label: "Ignore crop development and harvest only when field labour happens to be available." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source distinguishes physiological maturity from commercial maturity and market acceptability, so the harvest standard must connect crop development with intended market and use.", incorrect: "Harvest maturity must be linked to crop development and market purpose. Use reliable maturity indices together with buyer, variety, use, shelf-life, and transport requirements." }
          },
          {
            id: "ph-2",
            prompt: "Which field-harvest practice best protects vegetable quality?",
            options: [
              { id: "a", label: "Use sharp clean tools and clean food-grade containers; minimise pulling, abrasion, drops, sunlight exposure, and soil contact; and handle produce gently." },
              { id: "b", label: "Throw harvested produce into rough containers and leave it in direct sun to speed field work." },
              { id: "c", label: "Drag containers through soil and stand on produce so fewer crates are needed." },
              { id: "d", label: "Use dirty blunt tools because harvest injuries do not affect spoilage or shelf life." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Clean cutting, gentle collection, suitable containers, shade, and avoidance of soil contact protect produce from injuries and contamination that cause later losses.", incorrect: "Quality loss often begins as harvest damage. Use clean sharp tools, gentle handling, protective containers, shade, and separation from soil and contamination." }
          },
          {
            id: "ph-3",
            prompt: "How do sorting and grading differ in a loss-control chain?",
            options: [
              { id: "a", label: "Sorting removes damaged or poor produce to reduce contamination and deterioration; grading classifies sound produce into defined quality, size, maturity, or market categories." },
              { id: "b", label: "Sorting and grading both mean leaving damaged and sound produce mixed together." },
              { id: "c", label: "Grading is only done before harvest, while sorting is never used after harvest." },
              { id: "d", label: "Sorting is a cooling method and grading is a pesticide treatment." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Sorting removes deterioration risks; grading matches sound produce to an agreed quality or market standard.", incorrect: "Separate poor or damaged produce early through sorting, then grade sound produce by the relevant market quality, size, maturity, or class criteria." }
          },
          {
            id: "ph-4",
            prompt: "Which practice best follows the source food-safety guidance after harvest?",
            options: [
              { id: "a", label: "Use clean equipment and safe water, observe pesticide pre-harvest intervals, keep produce off soil and animal-contaminated areas, and use only approved commodity-suitable treatments." },
              { id: "b", label: "Place harvested produce directly on livestock-affected soil and use any nearby pond water without checking contamination risk." },
              { id: "c", label: "Ignore pesticide pre-harvest intervals because washing always removes every residue risk." },
              { id: "d", label: "Move equipment from raw-manure areas into harvest areas without cleaning it." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Food safety is built from clean tools and water, controlled manure and soil contact, pesticide-interval compliance, and approved crop-suitable practices.", incorrect: "Protect food safety through clean equipment, safe water, pre-harvest interval compliance, separation from manure and animal contamination, and verified commodity-suitable handling or treatment practices." }
          }
        ]
      }
    },
    {
      id: "field-diagnosis-in-vegetable-crops",
      index: 29,
      title: "Field diagnosis in vegetable crops",
      eyebrow: "Module 29",
      description: "Diagnose vegetable health problems through structured observation, a biotic\u2013abiotic process of elimination, evidence-led questioning, and responsible IPM-aligned recommendations.",
      lessons: [
        {
          id: "diagnose-by-observation-and-elimination",
          title: "Diagnose by observation and elimination",
          duration: "40 min",
          kicker: "Observe the plant, plot, pattern, and production history before naming a cause",
          summary: "Use a disciplined field-visit sequence to distinguish symptoms from signs, connect patterns with possible causes, and eliminate hypotheses without guessing.",
          outcomes: [
            "Inspect affected plants, roots, groups of plants, and field patterns systematically during a diagnosis visit.",
            "Differentiate biotic from abiotic cause categories and link symptoms to multiple plausible causes.",
            "Gather farmer, crop-history, soil, climate, input, and pattern evidence before narrowing a diagnosis."
          ],
          sections: [
            {
              heading: "Start with a process of elimination, not a product decision",
              body: "The source defines field diagnosis as diagnosing a plant-health problem through a process of elimination. It separates possible causes into biotic categories\u2014such as insect pests, mites, viruses, bacteria, fungi, water moulds, nematodes, and phytoplasma\u2014and abiotic categories such as water, temperature, nutrients, and chemical injury. A similar symptom can arise from more than one cause, and more than one problem can occur in the same plant. Therefore, symptoms such as wilt, leaf or fruit spots, yellowing, mosaic, distortion, little leaf, galls, drying, necrosis, or blight are starting points for investigation, not proof of a single causal agent.",
              callout: "Do not turn a visible symptom into a diagnosis. Use it to build a shortlist of causes that must be tested against field evidence."
            },
            {
              heading: "Follow the four-part field-visit sequence",
              body: "The source\u2019s field-visit sequence begins by getting close: identify affected plant parts, changes in shape, colour, and growth, and visible signs such as insects, fungi, or other pests. Next, examine the whole plant and roots, locating symptoms within the plant, identifying affected growth stages, and assessing severity. Then examine a group of plants: determine incidence, distribution, and whether the pattern is random, at plot edges, in patches, or aligned with machinery or a field operation. Finally, speak to farmers and local extension workers to determine when the problem appeared, whether it is new, how soil type and climate patterns may matter, which varieties were used, and what chemical or other inputs were recently applied."
            },
            {
              heading: "Use plant patterns to refine the diagnostic question",
              body: "The source advises linking symptoms with possible causes and refining the diagnosis by asking more questions and scouting the field. Compare localised versus symmetrical symptoms, isolated versus widespread incidence, plant age, variety, crop management, field history, and root condition. Where appropriate, examine internal symptoms by cutting the specimen. A pattern of symptoms can be influenced by nutrient status, water moulds, fungi, bacteria, nematodes, insects, mites, viruses, phytoplasma, or physical and herbicide injury. Use photos, crop guides, technical guides, and experienced support to test hypotheses. If information is lacking, visit the field where possible rather than making a remote guess."
            }
          ]
        },
        {
          id: "turn-evidence-into-responsible-recommendations",
          title: "Turn evidence into responsible recommendations",
          duration: "36 min",
          kicker: "Recommend from evidence, severity, and prevention\u2014not certainty theatre",
          summary: "Translate a carefully qualified diagnosis into an IPM-aligned recommendation, a prevention plan, and a clear feedback loop with the farmer and specialist support where needed.",
          outcomes: [
            "State a diagnosis with appropriate confidence, uncertainty, supporting evidence, and next verification steps.",
            "Use severity, the source\u2019s Big 5 review, and IPM principles to select proportionate recommendations.",
            "Build prevention, resistance-management, beneficial-insect protection, and farmer feedback into the recommendation."
          ],
          sections: [
            {
              heading: "Collect enough evidence to make a qualified recommendation",
              body: "The source\u2019s diagnosis summary calls for careful specimen examination, additional information gathering, inspection of internal symptoms where appropriate, comparison of symmetrical and localised patterns, field visits when information is lacking, use of photos, guides, and experience, consideration of multiple problems in one plant, and detailed cause descriptions. It explicitly says not to guess and to seek support from others. A professional recommendation should therefore record observed symptoms and signs, field pattern, crop stage, likely cause categories, evidence for and against the leading hypotheses, severity, any missing information, and the next verification action. This makes the recommendation auditable and reduces the risk of treating the wrong problem.",
              callout: "A useful diagnosis may conclude that more evidence is needed. Naming uncertainty and the next observation is safer and more professional than a confident unsupported guess."
            },
            {
              heading: "Apply IPM and severity to choose proportionate actions",
              body: "The source\u2019s recommendation summary directs advisors to consider the Big 5, assess severity, use personal judgement wisely, and ensure IPM principles are applied. Recommendations should therefore start with the verified cause category and the severity, distribution, crop stage, and economic or quality risk. Link immediate actions with cultural, sanitation, water, nutrition, crop-management, and monitoring options before considering any crop-protection intervention. When a crop-protection product is legally and technically appropriate, follow local labels and registration requirements, use the correct resistance-management approach, and do not promote restricted materials or products that harm beneficial insects. The source specifically encourages alternation of mode-of-action groups and avoidance of red-listed pesticides and harmful effects on beneficial insects."
            },
            {
              heading: "Close the loop through prevention and farmer feedback",
              body: "The source asks advisors to provide prevention advice for the next season, seek specialist support rather than guess, and obtain farmer feedback for sharing with others. Convert the diagnosis into a prevention plan that may include crop rotation or hygiene where relevant, variety choice, water or drainage changes, soil or nutrient correction, safer input records, pest and disease monitoring, protected beneficial organisms, and early reporting triggers. Record what was recommended, why, when it was applied, and what happened afterward. Feedback from the farmer helps distinguish an effective intervention from a coincidental improvement and builds a stronger local diagnostic record for future advisory work."
            }
          ]
        }
      ],
      assessment: {
        id: "field-diagnosis-in-vegetable-crops-check",
        title: "Vegetable field-diagnosis check",
        description: "Apply systematic observation, symptom-and-cause elimination, evidence gathering, severity assessment, IPM, and prevention principles to a vegetable field-diagnosis decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "fd-1",
            prompt: "What is the source\u2019s central principle for diagnosing plant-health problems?",
            options: [
              { id: "a", label: "Use a process of elimination that compares biotic and abiotic causes against symptoms, signs, field patterns, history, and further evidence." },
              { id: "b", label: "Treat the first visible symptom as proof of one pest or disease without examining the crop or field." },
              { id: "c", label: "Assume every yellow leaf is caused by the same nutrient shortage in every crop and season." },
              { id: "d", label: "Select a pesticide before gathering any plant, field, farmer, or crop-history evidence." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source frames diagnosis as a process of elimination between biotic and abiotic causes using plant, field, and production-history evidence.", incorrect: "Symptoms are not proof. Build and test a cause shortlist using observations, signs, roots, patterns, crop history, farmer information, and further inspection." }
          },
          {
            id: "fd-2",
            prompt: "Which sequence best follows the source\u2019s field-visit steps?",
            options: [
              { id: "a", label: "Inspect affected parts closely; examine the whole plant and roots; assess incidence and distribution across plants; then interview farmers and extension workers about timing, variety, inputs, soil, and climate." },
              { id: "b", label: "Ask for a product preference first, then inspect only one leaf and leave without checking roots, patterns, or field history." },
              { id: "c", label: "Ignore distribution and farmer history because symptoms always have one identical cause." },
              { id: "d", label: "Inspect only the most damaged plant after choosing a treatment for the entire field." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The sequence moves from close inspection through whole-plant and root assessment to population pattern and field-history evidence.", incorrect: "A sound visit gathers evidence at several scales: affected parts, whole plant and roots, groups and distribution, then crop and management history from people who know the field." }
          },
          {
            id: "fd-3",
            prompt: "A field shows yellowing in scattered patches, but the farmer recently changed water management and applied a new chemical input. What is the most defensible next step?",
            options: [
              { id: "a", label: "Inspect symptom distribution, plant and root condition, timing, crop stage, water pattern, input history, and possible signs; compare both biotic and abiotic hypotheses before recommending action." },
              { id: "b", label: "Assume a virus immediately because yellowing always proves viral infection." },
              { id: "c", label: "Apply a crop-protection product without checking soil, water, chemical injury, nutrient status, roots, or field pattern." },
              { id: "d", label: "Ignore the new management history because plant symptoms are unrelated to field operations." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Yellowing has multiple possible causes; the new water and chemical history is diagnostic evidence that must be assessed alongside biotic possibilities.", incorrect: "Do not diagnose from colour alone. Examine patterns, roots, timing, water, input history, signs, and crop context to eliminate both biotic and abiotic hypotheses." }
          },
          {
            id: "fd-4",
            prompt: "Which recommendation best follows the source\u2019s responsible advisory approach?",
            options: [
              { id: "a", label: "State evidence and uncertainty, assess severity, apply IPM, include prevention and monitoring, alternate appropriate mode-of-action groups when legally relevant, protect beneficial insects, seek support when needed, and obtain farmer feedback." },
              { id: "b", label: "Make a certain diagnosis without evidence, skip prevention, and recommend any available product regardless of restrictions or beneficial insects." },
              { id: "c", label: "Treat every crop problem with the same intervention and never record outcome or farmer feedback." },
              { id: "d", label: "Ignore severity, crop stage, distribution, legal labels, and the possibility that more evidence is needed." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source requires evidence-led recommendations, severity judgement, IPM, prevention, mode-of-action awareness, beneficial-insect protection, support-seeking, and feedback.", incorrect: "Responsible recommendations are proportionate and transparent. Ground them in evidence and severity, follow IPM and local legal requirements, prevent recurrence, protect beneficials, and seek support or feedback when needed." }
          }
        ]
      }
    },
    {
      id: "disease-identification-and-management",
      index: 30,
      title: "Disease identification and management",
      eyebrow: "Module 30",
      description: "Identify plant disease with symptoms, signs, patterns, and cause categories, then build preventive, IPM-aligned management around host, pathogen, and environment evidence.",
      lessons: [
        {
          id: "identify-disease-with-symptoms-signs-and-patterns",
          title: "Identify disease with symptoms, signs, and patterns",
          duration: "40 min",
          kicker: "Separate disease evidence from look-alike crop stress before acting",
          summary: "Scout systematically, distinguish symptoms from signs, compare plant-part patterns, and rule out abiotic and insect stresses before classifying a disease cause.",
          outcomes: [
            "Identify affected plants and record symptoms, signs, patterns, crop part, and level of incidence.",
            "Distinguish biotic disease categories from non-disease abiotic and insect stress.",
            "Use leaf, fruit, stem, root, and whole-plant evidence to form and verify a qualified disease hypothesis."
          ],
          sections: [
            {
              heading: "Scout before you classify",
              body: "The source begins disease identification with field scouting and sample collection. Its first steps are to identify affected plants, check symptoms and signs, check the pattern of infection, consult local experts or agricultural advisors when unsure, and seek laboratory testing when available. Disease may arise from fungi, water moulds or oomycetes, bacteria, viruses, nematodes, and related living agents, but temperature, soil and canopy moisture, light, nutrient availability, chemical toxicity, soil pH, and host susceptibility can also cause or contribute to symptoms. Not all plant problems are caused by pathogens, and environmental or insect stress can closely resemble disease.",
              callout: "A disease label is a hypothesis until symptoms, signs, pattern, crop history, and alternative causes have been checked together."
            },
            {
              heading: "Read symptoms across plant parts and the whole field",
              body: "The source lists deformed leaves, shoot or leaf blight, fruit spot, fruit rot, canker, leaf spots, wilt, vascular wilt, root rot, yellowing, mosaic, and stunting as diagnostic starting points. It uses plant part as an entry point: leaf yellowing, mosaic, or spots can indicate different categories; fruit spots, rot, or deformation need different checks; stem collar rot, blight, or spots narrow the question; roots may show rot or galls; and whole plants may show wilt with or without yellowing, bacterial ooze, stunting, or pale colour. Compare the observed symptom with signs of a biotic agent and known crop, field, and input history. A single symptom can have more than one cause."
            },
            {
              heading: "Use infection pattern and severity to refine the decision",
              body: "Check infection pattern, amount of infected plants, and neighbouring fields. The source uses incidence below 30% as low, 30% to 50% as moderate, and above 50% as high as a practical severity frame. Record whether symptoms are localised or widespread and associated with moisture, field edges, water movement, crop density, machinery, or recent inputs. Review crop history, weather, irrigation, nutrition, and previous disease occurrence. Pattern helps distinguish broad abiotic influences from spreading pathogens, but it does not replace confirmation from signs, expert support, or testing where the decision has high consequences."
            }
          ]
        },
        {
          id: "manage-disease-through-prevention-and-ipm",
          title: "Manage disease through prevention and IPM",
          duration: "38 min",
          kicker: "Break the disease cycle before relying on a treatment response",
          summary: "Match management to fungal, bacterial, viral, and nematode risks through resistant material, sanitation, clean inputs, water and canopy management, rotation, vector control, and lawful crop-protection decisions.",
          outcomes: [
            "Build preventive management from pathogen, host, environment, and disease-history evidence.",
            "Differentiate disease-management priorities for fungi and water moulds, bacteria, viruses, and nematodes.",
            "Use IPM and local legal requirements when considering crop-protection products or vector management."
          ],
          sections: [
            {
              heading: "Use prevention to interrupt disease development",
              body: "The source\u2019s general fungal-disease management begins with resistant or tolerant varieties where available, pathogen-free seed, removal of infected plants and debris, crop rotation, destruction of alternate hosts, clean tools, good drainage and land preparation, suitable plant spacing, and avoidance of excessive moisture or prolonged leaf wetness. Water mould and moisture-associated problems require special attention to drainage, irrigation practice, crop overlap, humidity, and leaf wetness. Use disease history, susceptible crop family, weather, soil, canopy condition, and planting material quality to select the preventive combination rather than applying a generic response.",
              callout: "The strongest disease recommendation usually changes the conditions that allow disease to establish, survive, and spread\u2014not only the symptoms that are visible today."
            },
            {
              heading: "Adapt management to the disease cause category",
              body: "The source describes bacteria as organisms that can survive in crop residues, seed, tubers, volunteer plants, soil, and water, and spread mechanically, through water, insects, or infected planting material. Its bacterial-disease principles include resistant varieties, pathogen-free seeds or seedlings, removal of infected plants or branches, decontamination of tools and hands, adjusted watering to prevent spread, balanced fertilisation, and rotation with non-host crops. Viral diseases require prevention because infected plants are not cured by a later treatment; use monitoring, removal of infected plants and host weeds where appropriate, clean planting material, and management of relevant vectors through IPM. Root-knot nematode risks call for resistant varieties or rootstocks where available, rotation, soil-structure improvement, and locally validated soil-health measures."
            },
            {
              heading: "Keep crop-protection decisions lawful, precise, and integrated",
              body: "The source distinguishes preventive, contact, local-systemic, systemic, and curative crop-protection concepts, but a product category is not a diagnosis or a substitute for prevention. When crop-protection action is legally registered and technically justified, follow the local label, crop registration, pre-harvest interval, personal-protection, water-protection, resistance-management, and beneficial-insect requirements. Select the action from verified cause, crop, growth stage, severity, disease forecast, and preventive measures already in place. Avoid working on wet or diseased crops in ways that spread infection, and clean tools, hands, containers, and equipment between affected and clean areas."
            }
          ]
        }
      ],
      assessment: {
        id: "disease-identification-and-management-check",
        title: "Disease-identification and management check",
        description: "Apply scouting, symptoms, signs, infection pattern, cause categories, prevention, IPM, and responsible management to a vegetable disease decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "dm-1",
            prompt: "What is the most defensible first sequence when a vegetable field shows disease-like symptoms?",
            options: [
              { id: "a", label: "Identify affected plants; check symptoms and signs; assess infection pattern and incidence; review crop, weather, water, nutrition, and input history; seek expert or laboratory support when uncertainty remains." },
              { id: "b", label: "Assume every symptom is a fungal disease and select a product before inspecting the field." },
              { id: "c", label: "Ignore abiotic and insect stress because disease symptoms can only have one possible cause." },
              { id: "d", label: "Assess only one leaf and never check roots, neighbouring fields, crop history, or planting material." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source requires systematic scouting, symptoms and signs, infection pattern, field history, and expert or laboratory support when needed.", incorrect: "Start with evidence. Scout affected plants and field patterns, check symptoms and signs, review abiotic factors and history, and seek expert or laboratory confirmation when the diagnosis remains uncertain." }
          },
          {
            id: "dm-2",
            prompt: "Why must an advisor check abiotic factors when investigating a suspected disease?",
            options: [
              { id: "a", label: "Because moisture, temperature, nutrients, chemical toxicity, pH, and other non-living stresses can resemble or contribute to disease symptoms." },
              { id: "b", label: "Because environmental conditions do not affect plant health or pathogen development." },
              { id: "c", label: "Because every root rot, wilt, spot, or yellow leaf is always caused by the same pathogen." },
              { id: "d", label: "Because disease management never needs crop, water, soil, canopy, or input information." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source explicitly notes that not all plant problems are caused by pathogens and that abiotic factors can cause or contribute to similar symptoms.", incorrect: "Check non-living stresses as well as pathogens. Water, temperature, nutrients, chemical injury, pH, and canopy conditions can mimic, predispose crops to, or worsen disease symptoms." }
          },
          {
            id: "dm-3",
            prompt: "Which integrated action set best prevents spread of a bacterial disease problem?",
            options: [
              { id: "a", label: "Use clean planting material and resistant varieties where available, remove infected plants or branches, decontaminate tools and hands, adjust water management to reduce spread, rotate with non-hosts, and maintain balanced crop conditions." },
              { id: "b", label: "Move from infected plants to healthy plants with uncleaned tools and increase water flow through affected areas." },
              { id: "c", label: "Rely only on a product decision and keep infected residues, contaminated planting material, and uncleaned equipment in use." },
              { id: "d", label: "Ignore crop rotation, planting-material health, water movement, sanitation, and field history because bacteria cannot spread through them." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects clean planting material, resistance, removal, tool hygiene, water management, balanced fertility, and non-host rotation in bacterial-disease management.", incorrect: "Bacterial-disease prevention is integrated: protect planting material, remove inoculum, decontaminate tools and hands, manage water spread, rotate crops, and maintain crop resilience." }
          },
          {
            id: "dm-4",
            prompt: "What is the correct role of a crop-protection product in the source\u2019s disease-management framework?",
            options: [
              { id: "a", label: "It is one legally registered, label-directed component of an IPM plan selected from verified diagnosis, crop, stage, severity, forecast, and preventive measures\u2014not a substitute for diagnosis or prevention." },
              { id: "b", label: "It is the first and only step, regardless of cause, crop registration, severity, label, beneficial insects, or disease history." },
              { id: "c", label: "It can cure viral infection in established plants without removing sources or managing vectors." },
              { id: "d", label: "It removes the need for sanitation, resistant material, drainage, crop rotation, monitoring, or record keeping." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. A justified crop-protection action must be legally registered and label-directed, and it works alongside diagnosis, prevention, IPM, resistance management, and monitoring.", incorrect: "Do not use a product as a substitute for diagnosis. Integrate any legal label-directed crop-protection action with prevention, sanitation, crop history, water management, resistant material, and monitoring." }
          }
        ]
      }
    },
    {
      id: "insect-pests-and-mites-identification-and-management",
      index: 31,
      title: "Insect pests and mites identification and management",
      eyebrow: "Module 31",
      description: "Identify insect pests and mites through life cycle, damaging stage, feeding pattern, crop part, and vector risk, then manage them through source-grounded integrated pest management.",
      lessons: [
        {
          id: "recognise-pest-life-cycles-and-damage-patterns",
          title: "Recognise pest life cycles and damage patterns",
          duration: "42 min",
          kicker: "Use life stage, feeding pattern, crop part, and vector risk to guide a defensible pest diagnosis",
          summary: "Distinguish complete and incomplete metamorphosis, link pests and mites to the crop parts they affect, and use damage patterns and field scouting to separate chewing, mining, sucking, boring, and mite injury.",
          outcomes: [
            "Distinguish complete metamorphosis from incomplete metamorphosis and identify the damaging stage relevant to scouting.",
            "Classify crop injury from chewing, mining or boring, sucking, and mite pests using plant-part and pattern evidence.",
            "Record pest presence, life stage, crop part affected, field distribution, and vector-linked risk before selecting management."
          ],
          sections: [
            {
              heading: "Start with the pest life cycle and damaging stage",
              body: "The source distinguishes complete metamorphosis\u2014egg, larva, pupa, and adult\u2014from incomplete metamorphosis\u2014egg, nymph, and adult. Caterpillars, leaf miners, fruit flies, *Tuta absoluta*, and many beetles are presented as complete-metamorphosis examples; whiteflies, aphids, cotton stainers, green leafhoppers, and mealybugs are presented as incomplete-metamorphosis examples. This is not taxonomy for its own sake: control must be matched to the stage that is present and causing harm. A larva inside a leaf, fruit, shoot, or pod creates a different scouting and management question from an exposed adult, nymph, or egg mass.",
              callout: "Field discipline: record the stage you actually observe. Do not assume the adult seen on the crop is the stage causing the injury."
            },
            {
              heading: "Read feeding patterns in crop context",
              body: "The source groups visible injury into sucking insects, miners and borers, and chewing insects. Chewing larvae and beetles can leave holes, skeletonised tissue, or missing leaf area; leaf miners create tunnels; borers damage shoots, fruit, or pods; and mites can affect leaves, branches, and fruit. Use crop and plant part to narrow the question: examples in the source include fruit flies in cucurbit and solanaceous fruit, *Liriomyza* leaf miner in leaves, *Tuta absoluta* on tomato leaves and fruit, caterpillar damage in brassicas and legumes, beetle shot holes on brassicas and solanaceous crops, and red or broad mite injury across vegetables. Feeding damage is a clue, not a substitute for finding the pest or its life stage."
            },
            {
              heading: "Treat sucking pests as a crop-health and vector question",
              body: "The source warns that sucking-insect damage is not always easy to evaluate because direct tissue damage may appear limited while virus transmission can carry serious consequences. Whiteflies, aphids, and thrips therefore require inspection of growing points, shoot tips, leaf undersides, and the field pattern as well as crop symptoms. The source links whitefly, aphid, and thrips contexts to virus-affected crops and advises removal of whole plants when viral symptoms are present. Record pest presence, natural enemies, plant symptoms, nearby weeds or host plants, crop stage, and affected area so that management can protect the crop rather than react only to the most visible insects."
            }
          ]
        },
        {
          id: "manage-pests-and-mites-with-integrated-ipm",
          title: "Manage pests and mites with integrated IPM",
          duration: "41 min",
          kicker: "Break pest build-up and virus spread with sanitation, exclusion, biological control, and proportionate action",
          summary: "Build an IPM response around monitoring, clean cultivation, crop and canopy management, trap and barrier selection, natural enemies, botanical or biological tools, and lawful label-directed escalation when justified.",
          outcomes: [
            "Select cultural, mechanical, physical, biological, and host-resistance measures that fit the observed pest and crop context.",
            "Use sanitation, weed management, reflective mulch, netting, and carefully selected traps to reduce pest pressure and vector risk.",
            "Position botanical, biological, and synthetic crop-protection options as evidence-led, crop-guide and label-directed parts of IPM."
          ],
          sections: [
            {
              heading: "Remove sources and favourable conditions before escalating",
              body: "The source begins crop management with cultural control: crop rotation, intercropping, mulch, weed management, removal and disposal of virus-infected and insect-infested plants or plant parts away from the field, appropriate crop density, aeration, and end-of-cycle crop-residue removal. It also advises scouting growing points, shoot tips, and leaf undersides; avoiding work in wet conditions; and using repellent or attractant plants and bird perches where appropriate to support a more resilient field system. For pest groups that pupate in soil, the source identifies ploughing and harrowing as a way to reduce pupation opportunity. These actions reduce pest sources and spread pathways; they should be planned from the crop, pest biology, field history, and season rather than copied as a universal checklist.",
              callout: "IPM starts before a spray decision: remove infested material, manage weeds and crop residues, and reduce the conditions that allow pests or vectors to build up."
            },
            {
              heading: "Use barriers, traps, and natural enemies with a target in mind",
              body: "The source includes reflective plastic mulch and protective netting to reduce or exclude vector pests; yellow and blue sticky traps for relevant low-flying insects; pheromone traps for target moths and fruit flies; light traps; fruit bagging; and direct collection or removal of adults, larvae, and pupae on small areas. Trap type, placement, target pest, and field observation must agree. The source cautions that sweet, sticky, and light traps can also capture beneficial insects, and notes that pheromone trapping can improve target specificity where available. It also identifies parasitoids, predators such as lady beetles, spiders, and earwigs, and insect pathogens such as NPV, *Beauveria*, *Metarhizium*, and *Bacillus thuringiensis* as biological-control resources for keeping pest populations at tolerable levels."
            },
            {
              heading: "Keep product decisions lawful, precise, and integrated",
              body: "The source presents biopesticides and botanical options including neem extract, botanical sprays, plant ash, and microbial products, while its pest pages repeatedly direct learners to crop guides for pest-specific product choices. When a crop-protection action is needed, confirm the pest and life stage, crop and crop stage, field severity, locally legal registration, label instructions, personal protection, pre-harvest interval, resistance management, and non-target effects. A botanical, biological, or synthetic product is not a replacement for monitoring, sanitation, exclusion, or protection of natural enemies. Use the least disruptive lawful option that fits the verified problem, and record the outcome for the next scouting decision."
            }
          ]
        }
      ],
      assessment: {
        id: "insect-pests-and-mites-identification-and-management-check",
        title: "Insect-pests and mites identification and management check",
        description: "Apply life-cycle, damage-pattern, vector-risk, scouting, and integrated pest-management evidence to vegetable insect-pest and mite decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "im-1",
            prompt: "Why does distinguishing complete from incomplete metamorphosis improve a field pest-management decision?",
            options: [
              { id: "a", label: "It helps the advisor identify the life stage present and match scouting or management to the stage causing injury, such as a larva, nymph, adult, or pupa." },
              { id: "b", label: "It means all adults, larvae, and nymphs cause identical crop injury and need identical management." },
              { id: "c", label: "It removes the need to inspect plant parts, damage patterns, crop stage, or field distribution." },
              { id: "d", label: "It proves that an insect found on the crop must be the sole cause of every symptom." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects life cycle to the damaging stage, allowing scouting and IPM actions to be targeted rather than assumed.", incorrect: "Life-cycle knowledge matters because the stage seen and the stage causing injury may differ. Match inspection and management to the actual pest stage, crop part, and field evidence." }
          },
          {
            id: "im-2",
            prompt: "A cucurbit crop has leaf curling, scattered whiteflies on leaf undersides, nearby weeds, and plants with virus-like symptoms. Which response best reflects the source\u2019s management logic?",
            options: [
              { id: "a", label: "Scout and record vector presence and symptoms; remove virus-symptomatic plants and host weeds where appropriate; use reflective mulch or exclusion netting and relevant traps; protect natural enemies; and consider only lawful, label-directed IPM action if justified." },
              { id: "b", label: "Ignore the virus-like symptoms because sucking pests only matter when leaf tissue is completely missing." },
              { id: "c", label: "Keep symptomatic plants and weeds in place, then apply a product without checking crop registration, vector pressure, or non-target effects." },
              { id: "d", label: "Treat every curled leaf as a nutrient problem without inspecting pests, crop history, or disease-vector risk." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Whiteflies can create a vector-management question even when feeding damage appears limited; sanitation, host-weed control, exclusion, monitoring, beneficial-insect protection, and lawful IPM work together.", incorrect: "The source treats whiteflies and other sucking pests as possible virus vectors. Combine scouting, removal of symptomatic sources and host weeds where appropriate, barriers or mulch, target-aware traps, and careful lawful IPM rather than relying on one isolated action." }
          },
          {
            id: "im-3",
            prompt: "A brassica crop has shot-hole leaf damage and flea beetles are confirmed. Which management plan is most consistent with the source?",
            options: [
              { id: "a", label: "Monitor the crop, collect adults and larvae where practical, consider ploughing or harrowing to reduce pupae, and use a crop-guide and label-directed botanical or synthetic option only when justified within IPM." },
              { id: "b", label: "Assume all holes are caused by a pathogen and avoid inspecting or recording beetle activity." },
              { id: "c", label: "Apply an unverified product immediately and ignore crop, label, life stage, natural enemies, and cultural controls." },
              { id: "d", label: "Increase weed pressure and retain damaged residues because field sanitation cannot affect pest build-up." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source\u2019s flea-beetle guidance combines regular monitoring, collection, soil-stage disruption, and crop-guide-led product choices rather than a single unverified treatment.", incorrect: "Use the confirmed damage and pest identity to guide monitoring, practical removal, soil-stage management where appropriate, and only lawful crop-guide or label-directed intervention within an IPM plan." }
          },
          {
            id: "im-4",
            prompt: "What is the most responsible role for traps and biological tools in the source\u2019s IPM framework?",
            options: [
              { id: "a", label: "Use target-appropriate traps and conservation or use of natural enemies alongside scouting, sanitation, and crop management, while checking non-target effects because sticky, sweet, and light traps can capture beneficial insects." },
              { id: "b", label: "Use the same trap at the same placement for every pest and assume it cannot affect beneficial organisms." },
              { id: "c", label: "Replace pest identification and field scouting with any available light or sticky trap." },
              { id: "d", label: "Exclude biological control because natural enemies and insect pathogens have no role in managing pest populations." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source presents traps and biological control as targeted, integrated tools and explicitly warns that some traps can also catch beneficial insects.", incorrect: "Trap choice must match the target pest and be combined with monitoring, sanitation, barriers, crop management, and biological control. Protect beneficial organisms and do not treat a trap as a stand-alone diagnosis or solution." }
          }
        ]
      }
    },
    {
      id: "integrated-pest-management",
      index: 32,
      title: "Integrated pest management",
      eyebrow: "Module 32",
      description: "Use prevention, monitoring, evidence-led intervention, and agroecosystem stewardship to select integrated pest-management actions before relying on chemical control.",
      lessons: [
        {
          id: "use-ipm-as-an-observation-to-decision-process",
          title: "Use IPM as an observation-to-decision process",
          duration: "43 min",
          kicker: "Prevent, monitor, analyse, and decide before choosing an intervention",
          summary: "Treat IPM as an ecosystem-based advisory process that combines prevention, monitoring, and proportionate intervention using crop, pest, weather, soil, and economic evidence.",
          outcomes: [
            "Explain IPM as an ecosystem approach and decision-making process rather than a pesticide schedule.",
            "Use prevention, monitoring, and intervention as an ordered framework for a crop-pest decision.",
            "Scout and record pest, plant, field-pattern, and environmental evidence needed to select an IPM response."
          ],
          sections: [
            {
              heading: "Define IPM by its decision process",
              body: "The source defines integrated pest management as an ecosystem approach to crop production and protection that combines management strategies and practices to grow healthy crops while minimizing pesticide use, agroecosystem disruption, and loss of natural pest-control mechanisms. It frames IPM as multidisciplinary decision making: agronomy and soil science, weather and climatology, entomology and acarology, plant pathology, and economics all shape a sound choice. The source\u2019s working sequence is prevention, monitoring, and intervention. Prevention asks how crop and field conditions can reduce pest establishment; monitoring identifies what is actually happening; intervention selects and plans a proportionate action only after the evidence is understood.",
              callout: "IPM is not a fixed package for every crop. It is an evidence-led process of observation, analysis, decision making, and respect for the agroecosystem."
            },
            {
              heading: "Ask decision-ready questions before acting",
              body: "The source begins with questions: what is normal, what is the problem, and what could occur under normal conditions? Proper identification and understanding of the cause are critical. Examine how a suspected pest attacks and what it attacks\u2014leaf, fruit, stem, root, or whole plant\u2014then inspect surrounding cultivated plants and field pattern. Random distribution, a single affected row, field borders, and row interiors can point to different influences. Prevention remains the preferred approach, but it must fit crop management and a verified problem rather than an assumed cause."
            },
            {
              heading: "Scout for evidence that can change a decision",
              body: "The source asks learners to scout differently each time, inspect a minimum number of plants in a problem spot, and examine leaves, stems, flowers, fruit, roots, and soil. Record observations quantitatively in a simple way, map problems and damage, collect or draw pests for identification when needed, and note environmental conditions such as water, temperature, spacing, soil, weeds, and diseases. A field sketch linking plant condition and its environment helps turn observation into an auditable hypothesis. Scouting is not a search for proof of a preferred intervention; it is the evidence that decides whether intervention is necessary at all."
            }
          ]
        },
        {
          id: "select-and-review-integrated-ipm-actions",
          title: "Select and review integrated IPM actions",
          duration: "44 min",
          kicker: "Build a method hierarchy that protects crop health, beneficial organisms, and people",
          summary: "Combine cultural, physical, mechanical, biological, and carefully constrained chemical measures around the verified pest problem, then evaluate whether the chosen IPM action was necessary and effective.",
          outcomes: [
            "Select cultural crop-management practices that reduce pest establishment, survival, and spread.",
            "Match physical, mechanical, and biological actions to pest biology while protecting beneficial organisms.",
            "Use chemical control only as a justified, registered, selective, label-directed last resort and evaluate results afterward."
          ],
          sections: [
            {
              heading: "Build prevention into the crop system",
              body: "The source\u2019s cultural controls reduce pest establishment, reproduction, dispersal, and survival through site and soil preparation, resistant or tolerant varieties, crop rotation, intercropping, and microclimate management. Integrated crop management makes these choices practical through healthy seedlings, correct spacing, raised beds, protection, mulching, trellising, good nutrition, appropriate soil moisture, drainage that avoids waterlogging, removal of old crops and weeds, and correct use of fertilisers. Select the combination from the crop, season, soil, water, pest history, and field constraints; cultural prevention is a management system, not a one-time action.",
              callout: "The best IPM intervention is often a field condition that prevents pest build-up before pests need to be killed."
            },
            {
              heading: "Target pests without disregarding beneficials",
              body: "The source presents physical and mechanical controls such as hand collection in small areas, protective net tunnels, yellow sticky traps, light traps, pheromone traps, and soil solarisation or biofumigation where suitable. Match trap type, placement, and lure to a verified target; sweet, sticky, and light traps can also capture beneficial insects, while pheromone traps may improve target selectivity where locally available. Biological control includes conserving or introducing predators and parasitoids, using trap crops or repellents, and applying agents such as *Bacillus thuringiensis*, NPV, entomopathogenic fungi, bacteria, viruses, or nematodes when they fit the target pest and life stage. The source emphasises that predators, parasitoids, and pathogens have specific prey, host, or target ranges, and unnecessary broad disruption can remove the crop\u2019s natural control capacity."
            },
            {
              heading: "Treat chemical control as the last, reviewed option",
              body: "The source calls chemical control the last solution and identifies risks including harm to soil life, beneficial insects, vegetables, the environment, households, and farm budgets. When a chemical action remains necessary, verify registration, target-pest fit, side effects, user and consumer safety, selectivity, dose and frequency, pre-harvest interval, hazard class, protective clothing, environmental precautions, storage, first aid, and expiry date. Apply only when needed and effectively, consider alternatives, and then ask whether the problem was serious, the action was necessary, the method worked as expected, the problem could be handled differently next time, or more information is needed. This review makes IPM a learning cycle rather than a repeated product decision."
            }
          ]
        }
      ],
      assessment: {
        id: "integrated-pest-management-check",
        title: "Integrated pest-management check",
        description: "Apply prevention, monitoring, evidence-led intervention, crop management, biological conservation, and responsible last-resort chemical stewardship to an IPM decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "ipm-1",
            prompt: "Which statement best describes the source\u2019s definition of integrated pest management?",
            options: [
              { id: "a", label: "An ecosystem-based decision process that combines prevention, monitoring, and proportionate intervention to grow healthy crops while minimizing pesticide use and disruption of natural pest control." },
              { id: "b", label: "A fixed pesticide schedule that should be applied to every crop before scouting begins." },
              { id: "c", label: "A method that ignores soil, weather, crop management, beneficial organisms, and economics because insecticides solve all pest problems." },
              { id: "d", label: "A way to replace field observation with a single product recommendation for any visible damage." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source defines IPM as a prevention-monitoring-intervention decision process that combines disciplines and protects crop health and agroecosystem function.", incorrect: "IPM is not a routine spray programme. It combines prevention, monitoring, analysis, and proportionate intervention using crop, pest, environment, beneficial-organism, and economic evidence." }
          },
          {
            id: "ipm-2",
            prompt: "A grower reports a patch of leaf damage near a field border. What is the most defensible first IPM sequence?",
            options: [
              { id: "a", label: "Inspect multiple plants and plant parts; identify or sample the pest or cause; map pattern and damage; record water, temperature, spacing, soil, weeds, and disease context; then decide whether intervention is needed." },
              { id: "b", label: "Apply an insecticide to the whole field before checking whether the damage is caused by a pest, disease, nutrient issue, or field condition." },
              { id: "c", label: "Inspect only one leaf and ignore borders, surrounding crops, roots, weeds, weather, and field pattern." },
              { id: "d", label: "Assume every border problem has the same cause and choose a trap before identifying the target organism." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source\u2019s scouting process captures plant, pest, distribution, and environmental evidence before an intervention is selected.", incorrect: "Start with field evidence. Inspect multiple plants and parts, identify or collect the suspected organism where needed, map the pattern, and record crop and environmental conditions before deciding whether intervention is necessary." }
          },
          {
            id: "ipm-3",
            prompt: "A moth pest is confirmed, but broad light and sticky trapping is also catching beneficial insects. Which adjustment best reflects the source\u2019s IPM hierarchy?",
            options: [
              { id: "a", label: "Use target-appropriate pheromone trapping where locally available, combine it with crop prevention and biological conservation, and review trap effects rather than increasing non-selective trapping automatically." },
              { id: "b", label: "Use every available light and sticky trap regardless of the target pest or beneficial-insect capture." },
              { id: "c", label: "Stop scouting because any trap that catches insects proves the crop is protected." },
              { id: "d", label: "Replace biological control with a broad-spectrum product before checking pest stage, damage, crop context, or alternatives." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source highlights target-aware pheromone trapping and warns that sweet, sticky, and light traps can also catch beneficial insects; prevention and biological conservation remain part of the response.", incorrect: "Match the control to the confirmed target and protect beneficials. Pheromone trapping may improve specificity, but it still belongs within prevention, monitoring, biological conservation, and review." }
          },
          {
            id: "ipm-4",
            prompt: "When can chemical control be considered in the source\u2019s IPM framework?",
            options: [
              { id: "a", label: "Only as a justified last solution after prevention, monitoring, and suitable alternatives are considered, using a registered, target-effective, selective and label-directed product with safety, PHI, environmental, storage, and follow-up checks." },
              { id: "b", label: "As the automatic first action for any insect, disease, weed, or symptom, without checking registration, target, safety, or alternatives." },
              { id: "c", label: "Whenever a product is available, even if it is broad-spectrum, expired, unsafe, unregistered, ineffective against the target, or harmful to beneficial insects." },
              { id: "d", label: "Without evaluating whether the problem was serious, the action was necessary, or the method worked as expected." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. Chemical control is the source\u2019s last solution and must be registered, selective where possible, target-effective, safe, label-directed, and evaluated after use.", incorrect: "The source places chemical control last. Verify the target and registration, choose the least disruptive safe option, follow label and PHI requirements, protect people and the environment, and evaluate the decision afterward." }
          }
        ]
      }
    },
    {
      id: "responsible-use-of-pesticides",
      index: 33,
      title: "Responsible use of pesticides",
      eyebrow: "Module 33",
      description: "Use label literacy, safe handling, calibrated application, stewardship, and resistance-aware decision making to minimize health and environmental risks when pesticide use is justified.",
      lessons: [
        {
          id: "read-labels-and-select-products-responsibly",
          title: "Read labels and select products responsibly",
          duration: "44 min",
          kicker: "Confirm target fit, hazard information, and legal instructions before a pesticide is opened",
          summary: "Read the label as a decision and safety document, distinguish product types, active ingredients, and modes of action, and select only a justified, registered, target-effective, and least-disruptive option within IPM.",
          outcomes: [
            "Extract crop, target-pest, dose, frequency, PHI, re-entry, safety, environmental, storage, and expiry instructions from a pesticide label.",
            "Interpret hazard colour bars and pictograms as action prompts for personal protection, hygiene, storage, and environmental protection.",
            "Distinguish pesticide type, active ingredient, formulation, and mode of action when considering a responsible product decision and resistance risk."
          ],
          sections: [
            {
              heading: "Treat the label as the first safety and fit check",
              body: "The source\u2019s first golden rule is to read and understand the label. Before use, check the recommended crop, target pest, environmental precautions, dose, frequency, pre-harvest interval, active ingredient, storage advice, re-entry time, safety advice, hazard class, expiry date, and mode of action. A pesticide is intended to prevent, destroy, or control a harmful organism or disease, but pesticide type must fit the target: for example, fungicides target fungi, insecticides insects, herbicides weeds, nematicides nematodes, and acaricides or miticides spiders or mites. A product name or a visible symptom is not enough evidence for use; confirm the target, crop, local legal registration, and label instructions first.",
              callout: "A pesticide decision is incomplete until the crop, verified target, local registration, label, pre-harvest interval, safety requirements, and environmental precautions all agree."
            },
            {
              heading: "Read hazard communication as an instruction to act",
              body: "The source presents hazard colour bars from extremely and highly hazardous through moderately and slightly hazardous to acute hazard unlikely, alongside pictograms. These indicators are not decoration. They communicate risk and actions such as wearing long sleeves and trousers, gloves, face protection, and boots; washing hands after use; protecting animals and aquatic life; and keeping chemicals locked away from children. The source also warns that different body areas vary in pesticide absorption and instructs users to stop spraying immediately if they develop fatigue, headache, nausea, or dizziness and to seek appropriate medical assistance rather than continuing work."
            },
            {
              heading: "Select for need, specificity, and stewardship",
              body: "The source distinguishes active ingredient\u2014the component that controls or repels the target\u2014from inert formulation ingredients such as carriers, stickers, spreaders, emulsifiers, and anti-foam agents. It also distinguishes systemic, contact, stomach, and repellent action, and links product choice to registration, target effectiveness, effect on beneficial insects, and user and consumer safety. Use a pesticide only when justified within IPM and select the least toxic, most selective legally registered option that fits the verified target. Prevent resistance by using non-chemical methods where possible, applying only when necessary at the advised rate, avoiding unverified mixes, and alternating different mode-of-action groups according to the label and locally relevant resistance-management guidance."
            }
          ]
        },
        {
          id: "mix-apply-and-maintain-sprayers-safely",
          title: "Mix, apply, and maintain sprayers safely",
          duration: "45 min",
          kicker: "Protect people, water, crops, and beneficial organisms through controlled mixing and precise application",
          summary: "Use personal protection, hygiene, measuring discipline, water-source safeguards, weather-aware timing, coverage, nozzle selection, calibration, and equipment maintenance to make a justified application safer and more effective.",
          outcomes: [
            "Prepare, measure, mix, and clean pesticide equipment without avoidable exposure or water contamination.",
            "Choose weather, coverage, nozzle, and calibration practices that reduce drift, waste, residue, and control failure.",
            "Maintain hygiene, sprayer condition, and post-application review as part of responsible pesticide stewardship."
          ],
          sections: [
            {
              heading: "Mix and measure without creating a second hazard",
              body: "The source requires protective clothing, gloves, and a mask during handling, mixing, and measuring. Keep clean water available; avoid dust and splashing; use a stick for mixing; replace the pesticide lid immediately; use proper measuring tools; and never reuse pesticide measuring devices to prepare food. Do not eat, drink, or smoke while handling pesticides. Never mix or fill sprayers close to water sources. When containers are empty, follow the source\u2019s triple-rinse procedure and use the rinse water only as directed in the spray tank before disposing of packaging carefully under applicable local rules. Mix only compatible products that the label or authoritative local guidance permits, following the source\u2019s solid-before-liquid sequence and maintaining agitation where the formulation requires it.",
              callout: "Accurate measurement protects more than the crop: too much raises cost, residues, and exposure; too little can fail to control the target and can increase resistance risk."
            },
            {
              heading: "Match application to weather, target location, and equipment",
              body: "The source explains that a product is only as good as its application. Spray effectiveness depends on weather, water quality, pest life cycle, equipment condition, operator technique, crop stage, and whether spray reaches the target. Cooler early morning or late afternoon conditions are generally preferred; avoid windy conditions, avoid rain expected within two to three hours, and use a light breeze only when its direction can be read. Many pests and diseases occur on leaf undersides, so coverage and target placement matter. Choose nozzle pattern for the product type, keep nozzle height and movement steady, and balance droplet size: smaller droplets can improve coverage but create drift risk. Spreaders and stickers can change coverage, adhesion, and rainfastness, so use them only as label-compatible, evidence-led components of the application."
            },
            {
              heading: "Calibrate, clean, protect, and review",
              body: "The source instructs users to check sprayers for leaks with clean water before use, calibrate output at least once per season, inspect nozzles for even and uniform application, clean equipment after each use, and replace nozzles frequently. Walking speed, pressure, lance height, nozzle choice, and crop stage all affect output. Poor calibration can create dangerous residues, pest resurgence, environmental and health risks, product failure, and wasted money. After application, wash hands, wash contaminated clothing separately, rinse splashes immediately, and do not clear nozzles by blowing. Record what was used, where, why, conditions, and outcome so the next IPM decision can assess control, safety, and resistance risk rather than repeating an unreviewed practice."
            }
          ]
        }
      ],
      assessment: {
        id: "responsible-use-of-pesticides-check",
        title: "Responsible use of pesticides check",
        description: "Apply label interpretation, personal and environmental safety, precise mixing and application, equipment calibration, and resistance-aware pesticide stewardship to a crop-protection decision.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "rp-1",
            prompt: "Which label-review sequence is essential before a pesticide is used on a crop?",
            options: [
              { id: "a", label: "Verify the recommended crop and target, local registration, dose and frequency, PHI and re-entry requirements, active ingredient and mode of action, hazard and safety advice, environmental precautions, storage, and expiry date." },
              { id: "b", label: "Check only the trade name because crop fit, target, safety, PHI, registration, and expiry do not affect responsible use." },
              { id: "c", label: "Use the product whenever pests are visible without reading the label or comparing the target and crop." },
              { id: "d", label: "Ignore hazard, environmental, storage, and re-entry information if the grower has used a similar container before." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source requires a full label check that connects crop and target fit with legal, safety, environmental, timing, and stewardship requirements.", incorrect: "Read the complete label before use. Responsible application depends on crop and target fit, registration, rate, timing, PHI, hazard, safety, environmental, storage, expiry, active-ingredient, and mode-of-action information." }
          },
          {
            id: "rp-2",
            prompt: "A worker plans to measure and mix pesticide beside an irrigation canal using a food measuring cup, no gloves, and a high water pour that creates splashes. What is the most responsible correction?",
            options: [
              { id: "a", label: "Move away from the water source; wear required protective clothing, gloves, and mask; use dedicated accurate measuring tools and a stick for mixing; avoid dust and splashing; close containers promptly; and keep pesticide tools separate from food preparation." },
              { id: "b", label: "Continue beside the canal because water makes mixing safer and food cups are accurate enough for pesticide handling." },
              { id: "c", label: "Increase the pour height so the container fills faster and remove gloves to improve hand control." },
              { id: "d", label: "Use an arbitrary quantity because exact measurement only changes cost, not safety, residues, efficacy, or resistance risk." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source requires water-source safeguards, PPE, dedicated measurement tools, controlled mixing, splash prevention, and prompt container handling.", incorrect: "Never mix or fill close to a water source. Use PPE and dedicated accurate measuring tools, mix carefully with a stick, prevent dust and splashes, and keep pesticide equipment out of food use." }
          },
          {
            id: "rp-3",
            prompt: "A grower wants to spray during hot, windy conditions with rain expected in two hours. The target is on leaf undersides, and the sprayer has not been calibrated this season. Which plan best follows the source?",
            options: [
              { id: "a", label: "Delay application; inspect leaks with clean water, calibrate output and nozzle uniformity, then spray only in suitable lower-stress weather with no near-term rain or strong wind, directing coverage to the verified target while controlling drift." },
              { id: "b", label: "Spray immediately because weather, drift, rain, crop stage, target location, coverage, nozzle choice, and calibration do not affect results." },
              { id: "c", label: "Increase pressure as much as possible in wind because smaller droplets cannot drift and calibration is unnecessary." },
              { id: "d", label: "Apply only to upper leaf surfaces even when the target is underneath, then repeat at a higher rate if control fails." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects weather, target location, coverage, nozzle condition, calibration, drift prevention, and even application to safe and effective crop protection.", incorrect: "Do not spray in unsuitable heat, wind, or near-term rain. First inspect and calibrate the sprayer, then apply in appropriate conditions with correct coverage and nozzle use that reaches the verified target without avoidable drift." }
          },
          {
            id: "rp-4",
            prompt: "Which pesticide-stewardship approach best reduces resistance and protects beneficial organisms when a pesticide is justified within IPM?",
            options: [
              { id: "a", label: "Use non-chemical controls where possible; apply only when necessary; choose a registered, target-effective, selective, less-toxic option; use the advised rate; avoid unverified mixes; and alternate appropriate mode-of-action groups according to label and local guidance." },
              { id: "b", label: "Use the same broad-spectrum product repeatedly at any rate because active ingredient and mode of action do not influence resistance or beneficial insects." },
              { id: "c", label: "Mix several products of unknown compatibility and lower every dose so the label, target effectiveness, and resistance guidance no longer matter." },
              { id: "d", label: "Choose products only by immediate knockdown and ignore registration, selectivity, target fit, user safety, PHI, environmental effects, and mode of action." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source pairs necessary, target-effective, selective pesticide use with correct rate, non-chemical options, compatibility discipline, mode-of-action rotation, and protection of beneficial organisms.", incorrect: "Responsible stewardship begins with IPM. When pesticide use is justified, select a registered and target-effective least-disruptive option, follow the advised rate and label, avoid unverified mixes, and use appropriate mode-of-action diversity with local guidance." }
          }
        ]
      }
    },
    {
      id: "weed-management",
      index: 34,
      title: "Weed management",
      eyebrow: "Module 34",
      description: "Diagnose weed pressure, identify weed groups and life-cycle risks, protect critical crop stages, and combine physical, cultural, biological, and lawful chemical measures within integrated weed management.",
      lessons: [
        {
          id: "diagnose-weed-pressure-and-critical-interference",
          title: "Diagnose weed pressure and critical interference",
          duration: "43 min",
          kicker: "Scout early, quantify risk, and protect the crop when competition matters most",
          summary: "Use field scouting, weed density, crop stage, and weed-host evidence to explain why a weed population matters and to time management before preventable yield and crop-protection losses occur.",
          outcomes: [
            "Explain how weeds reduce crop performance through competition for water, sunlight, nutrients, and field-management capacity.",
            "Use weed density and crop-stage evidence to prioritise control during the critical period of weed interference.",
            "Assess when weeds create additional pest, disease, operational, or soil-protection risks and opportunities."
          ],
          sections: [
            {
              heading: "Start with a field record, not a general complaint",
              body: "The source begins with a field exercise: select a weedy field, collect weeds from a 1 m \xD7 1 m area, and list five to ten weeds present locally. This establishes a decision-ready baseline before control begins. Scout early and frequently because crops are particularly susceptible to competition early in the season. Walk the full field in a zigzag pattern, inspect edges where weed populations may be high, and record weed type, density, crop stage, distribution, and whether weeds are flowering, seeding, or regrowing. The record makes it possible to distinguish a few isolated plants from a population that threatens the crop or the next crop cycle.",
              callout: "A weed-management decision starts by documenting what is present, where it is concentrated, how dense it is, and whether it can reproduce or regrow before selecting a control method."
            },
            {
              heading: "Protect the crop during the critical interference period",
              body: "The source explains that weeds compete with crops for water, sunlight, and nutrients and can reduce yield, while higher weed density creates a larger negative yield effect. It gives purple nutsedge in tomato and pepper as an example of measurable loss even at relatively low density. Timing therefore matters. The critical period of weed interference differs by crop: the source shows early periods after planting for cabbage and cucumber, a broader early window for direct-seeded tomato and onion, and the first four weeks for yellow squash. Use crop-stage and field evidence to keep the crop weed-free when competition is most damaging rather than treating control as a calendar task that is identical for every crop."
            },
            {
              heading: "Look beyond competition alone",
              body: "Weeds also affect water management, crop care, and harvest efficiency. The source notes that weeds can act as alternate hosts for insect pests such as whiteflies and aphids and for viral diseases, illustrating miniature marigold and downy thornapple as field examples. Flowering weeds can, however, harbour pollinators and predators, while certain weed cover can reduce erosion and contribute organic matter after decomposition. The key question is whether a species is growing faster than the crop, reproducing, hosting a crop threat, or serving a useful ecological function that can be managed without allowing competition or disease risk. This turns weed management into a crop-system decision rather than automatic removal of every non-crop plant."
            }
          ]
        },
        {
          id: "identify-and-manage-weeds-integratively",
          title: "Identify and manage weeds integratively",
          duration: "45 min",
          kicker: "Match control to morphology, life cycle, regeneration structures, and field conditions",
          summary: "Classify weeds as grasses, sedges, or broadleaves, identify life-cycle and regrowth risks, and combine physical, cultural, biological, and carefully constrained chemical measures to stop seed and tuber persistence.",
          outcomes: [
            "Classify grass, sedge, and broadleaf weeds from visible field characteristics before choosing a control method.",
            "Match annual, biennial, and perennial life-cycle and regeneration evidence to timely removal, suppression, or follow-up action.",
            "Build an integrated weed-management response using physical, cultural, biological, and lawful, label-directed chemical options when justified."
          ],
          sections: [
            {
              heading: "Identify the group before choosing the method",
              body: "The source says correct identification is needed to know which method can control a weed\u2019s growth and regrowth. Grasses have narrow leaves, parallel veins, round stems, visible nodes, and stems that are often hollow between nodes. Sedges may look grass-like but have a triangular stem cross-section and leaves in groups of three. Broadleaves have broad leaves, two cotyledons, and a central main vein. Use these field clues alongside local names and, where necessary, comparison samples or local expertise. Do not assume that a grass-like plant can be managed like an annual grass: a sedge or perennial species may rely on underground structures that require a different plan.",
              callout: "Identification is not a naming exercise. It tells the advisor whether removal, cutting, mulch, tillage, solarisation, biological control, or a lawful herbicide decision can stop both present growth and future regrowth."
            },
            {
              heading: "Break seed, tuber, and regrowth cycles",
              body: "The source stresses life cycle\u2014annual, biennial, or perennial\u2014and reproduction as the basis for timing. Uproot or control weeds with flowers and seeds before flowering or seed dispersal, remove weeds regularly, and take advantage of moist soil when young weeds can be uprooted more fully. The *Cyperus rotundus* example shows why top-growth cutting alone can fail: it is a perennial sedge with an extensive tuber system, and rhizomes or tubers left in the field can regrow. In contrast, the source presents *Eleusine indica* as an annual grass that can be addressed early through hoeing, hand removal, mulch, and cultural suppression. The management action must reach the plant\u2019s actual persistence mechanism, not simply make the field look clean temporarily."
            },
            {
              heading: "Build an integrated weed-management package",
              body: "The source organises weed control as physical, cultural, biological, and chemical measures. Physical options include hand weeding, hoeing, collecting tubers, and mulching. Cultural options include timely tillage or solarisation where suitable; the source illustrates plastic-cover solarisation for goosegrass and purslane. Biological control may fit specific weeds, such as purslane sawfly in the source example, but must match the verified target and local availability. Chemical control is not a substitute for identification or prevention. When a herbicide is justified, follow the registered product label for dose, mixing, disposal, crop and target fit, and protective equipment; use it only when necessary; check wind direction; control drift with appropriate nozzle, pressure, larger droplets, or a nozzle hood where label-compatible; and check sprayers before use. These constraints retain herbicide use within integrated weed management and the responsible-pesticide-use principles learned earlier."
            }
          ]
        }
      ],
      assessment: {
        id: "weed-management-check",
        title: "Weed-management check",
        description: "Apply early scouting, density and crop-stage interpretation, weed identification, life-cycle reasoning, integrated control, and lawful herbicide safeguards to vegetable-field weed decisions.",
        kind: "module",
        passMark: 80,
        questions: [
          {
            id: "wm-1",
            prompt: "Why does the source prioritise early, frequent weed scouting and control during crop-specific critical interference periods?",
            options: [
              { id: "a", label: "Because weeds compete for water, sunlight, and nutrients when crops are especially vulnerable early in the season; density and crop stage determine how urgently control protects yield." },
              { id: "b", label: "Because weeds only affect harvest appearance and never influence yield, crop care, water management, or crop protection." },
              { id: "c", label: "Because the same weed-control timing applies to every crop regardless of planting method, crop stage, weed density, or field pattern." },
              { id: "d", label: "Because weeds should always be ignored until they flower so that their life cycle can be observed without intervention." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source connects early crop vulnerability, weed density, and crop-specific critical interference periods with timely action to prevent yield loss.", incorrect: "Weed pressure is a crop-stage and density decision. Scout early and use crop-specific critical interference evidence to control weeds before competition, seed set, or regrowth creates avoidable loss." }
          },
          {
            id: "wm-2",
            prompt: "A grass-like weed has a triangular stem cross-section and leaves in groups of three. Which identification and management implication best follows the source?",
            options: [
              { id: "a", label: "Classify it as a sedge and investigate its life cycle and underground regenerative structures before choosing a method, because it may not respond like an annual grass." },
              { id: "b", label: "Classify it as a broadleaf because all grass-like plants have a central main vein and two cotyledons." },
              { id: "c", label: "Assume any grass-like plant is an annual and use only surface cutting without checking for tubers, rhizomes, or regrowth." },
              { id: "d", label: "Skip identification because physical, cultural, biological, and chemical measures work identically for every weed species." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source identifies triangular stems and leaves in groups of three as sedge clues and links identification with the choice of a control that addresses actual regrowth risk.", incorrect: "Use morphology before selecting control. A sedge may be grass-like in appearance but can have different life-cycle and underground persistence risks that must shape the management plan." }
          },
          {
            id: "wm-3",
            prompt: "Why can repeated cutting or shallow hand pulling fail against *Cyperus rotundus*?",
            options: [
              { id: "a", label: "Because it is a perennial sedge with an extensive tuber system; rhizomes or tubers left in the field can regrow, so management must address the regenerative structures." },
              { id: "b", label: "Because the plant has no underground structures and only reproduces through one short-lived seedling stage." },
              { id: "c", label: "Because seed dispersal is always the only source of its persistence, so tuber collection is unnecessary." },
              { id: "d", label: "Because weed management should wait until the crop harvest instead of responding to reproduction or regrowth evidence." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source explains that *Cyperus rotundus* regenerates through its tuber system; control must interrupt that persistence mechanism rather than only remove visible shoots.", incorrect: "A temporary clean appearance is not reliable control. For a perennial sedge, assess and address the structures that enable regrowth, then follow up within an integrated management plan." }
          },
          {
            id: "wm-4",
            prompt: "Which herbicide-use plan is most consistent with the source\u2019s integrated weed-management and responsible-use principles?",
            options: [
              { id: "a", label: "Identify the weed and assess physical, cultural, or biological options first; if a herbicide is justified, use only a registered label-directed crop-target fit, wear PPE, check the sprayer, account for wind, and use drift-reducing nozzle and pressure practices." },
              { id: "b", label: "Use herbicide as the first answer to every weed, ignore weed type and life cycle, spray in any wind, and use any nozzle or pressure without checking the sprayer." },
              { id: "c", label: "Apply a broad-leaf herbicide without considering crop fit, target, label, wind direction, drift, PPE, dosage, mixing, disposal, or persistence." },
              { id: "d", label: "Avoid scouting and use a high pressure setting in wind to create fine droplets because drift cannot affect nearby crops or people." }
            ],
            correctOptionId: "a",
            feedback: { correct: "Correct. The source places herbicide inside an integrated management package and requires product directions, necessary use, PPE, sprayer checks, wind awareness, and drift control.", incorrect: "Herbicide use must follow verified identification and integrated options. If justified, use a registered label-directed crop-target fit, protective equipment, maintained equipment, and drift-aware weather, nozzle, and pressure practices." }
          }
        ]
      }
    }
  ],
  finalAssessment: {
    id: "crop-advisor-final",
    title: "Crop Advisor Foundations final assessment",
    description: "Integrate advisory practice, soil context, crop observation, vegetable-production planning, cost-based decisions, crop-and-variety selection, crop-yield factors, climatic-risk management, topographic site interpretation, complete edaphic soil assessment, soil-protection planning, balanced plant nutrition, integrated nutrient management, acid-soil management, soil-health promotion, representative soil-sample collection, protected vegetable-nursery management, open-field bare-root seedling production, protected cellular seedling production, seedling-production planning, field preparation, mulching, trellising, transplanting, water management, irrigation-system selection, drip-system planning and maintenance, efficient vegetable fertilisation, field-care and maintenance decisions, harvest and post-harvest loss control, evidence-led field diagnosis, integrated disease management, insect-pest and mite identification and management, integrated pest-management decision making, responsible pesticide stewardship, and integrated weed management to qualify for certification.",
    kind: "final",
    passMark: 80,
    questions: [
      {
        id: "final-1",
        prompt: "A cereal crop is pale in a poorly drained depression, while adjacent ground is green. Before proposing a nutrient response, what combined evidence is most useful?",
        options: [
          { id: "a", label: "A single photograph of the pale area." },
          { id: "b", label: "Root and soil condition, moisture status, comparison plants, and the field\u2019s management history." },
          { id: "c", label: "Only the most recent fertiliser invoice." },
          { id: "d", label: "A yield target from a different field." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. The comparison integrates plant, soil, water, and management evidence before selecting an intervention.",
          incorrect: "The most defensible next step compares roots, soil and moisture conditions, crop condition, and management history."
        }
      },
      {
        id: "final-2",
        prompt: "Which sequence most closely reflects a disciplined advisory process?",
        options: [
          { id: "a", label: "Choose a product, then search for a matching symptom." },
          { id: "b", label: "Observe the pattern, frame the decision, collect relevant evidence, recommend with constraints, and follow up." },
          { id: "c", label: "Wait for a complaint, then provide an unrecorded verbal opinion." },
          { id: "d", label: "Use the same recommendation on every field to simplify records." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. The sequence turns field evidence into an auditable recommendation and a planned check on the outcome.",
          incorrect: "Start with observation and the field decision, then collect evidence, state constraints, and follow up."
        }
      },
      {
        id: "final-3",
        prompt: "Why is it important to separate distinct management zones when taking soil samples?",
        options: [
          { id: "a", label: "It ensures every sample has the same laboratory value." },
          { id: "b", label: "It allows each sample to represent the area for which a potentially different decision may be made." },
          { id: "c", label: "It removes the need to record sample depth." },
          { id: "d", label: "It guarantees a nutrient application will be required." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. Sampling should represent the decision area, especially when soil or management conditions differ across the field.",
          incorrect: "Separate zones so each sample represents the area to which a specific management decision may apply."
        }
      },
      {
        id: "final-4",
        prompt: "An advisor has a plausible diagnosis but lacks evidence needed for a high-consequence intervention. What is the appropriate response?",
        options: [
          { id: "a", label: "Proceed immediately to demonstrate confidence." },
          { id: "b", label: "State the conclusion as confirmed even though it is not." },
          { id: "c", label: "Explain the uncertainty, collect the decisive evidence or seek specialist input, and set a follow-up point." },
          { id: "d", label: "Delete the field notes so the uncertainty cannot be questioned." }
        ],
        correctOptionId: "c",
        feedback: {
          correct: "Correct. Proportionate uncertainty management protects both the grower and the quality of the advisory decision.",
          incorrect: "For a high-consequence intervention, communicate uncertainty and obtain the evidence or expertise needed before acting."
        }
      },
      {
        id: "final-5",
        prompt: "Before establishing a small commercial vegetable demonstration field, which planning approach is most defensible?",
        options: [
          { id: "a", label: "Start with the crop that is currently fashionable, then inspect the site later." },
          { id: "b", label: "Map the field system, check climate, soil, water, access, market, biological pressure, and farmer capability, then agree the layout and crop plan." },
          { id: "c", label: "Use a permanent layout without considering slope, sun, wind, or drainage." },
          { id: "d", label: "Base every production decision only on the soil colour." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. A defensible vegetable plan connects the rich-picture context with an agreed, site-specific crop and layout decision.",
          incorrect: "Begin with a rich picture and site appraisal that connects crop choice and layout to climate, soil, water, access, market, biology, and farmer capability."
        }
      },
      {
        id: "final-6",
        prompt: "A vegetable plan has quantified crop tasks, inputs, and expected yield, but its likely return is lower than the estimated production cost. What is the most appropriate next decision?",
        options: [
          { id: "a", label: "Proceed because the calculations are complete." },
          { id: "b", label: "Increase the assumed farm-gate price without evidence." },
          { id: "c", label: "Review the plan, reduce avoidable costs or change the strategy, then reassess expected returns." },
          { id: "d", label: "Remove seedling, fertiliser, and labour costs from the record." }
        ],
        correctOptionId: "c",
        feedback: {
          correct: "Correct. Cost planning supports a decision cycle: revise a weak financial plan before committing resources and retain the record for review.",
          incorrect: "When estimated benefits do not justify costs, revise the plan or strategy and reassess rather than changing assumptions or omitting real expenses."
        }
      },
      {
        id: "final-7",
        prompt: "A farmer wants a vegetable variety with strong local demand, but the proposed cultivar has uncertain performance in the area\u2019s expected season and elevation. What is the most defensible advisory response?",
        options: [
          { id: "a", label: "Plant it immediately because market demand is the only selection criterion." },
          { id: "b", label: "Select a variety only from the crop family name without checking field or market evidence." },
          { id: "c", label: "Review buyer requirements, local seasonal and elevation conditions, reliable supplier information, and farmer experience before agreeing a suitable variety." },
          { id: "d", label: "Avoid involving the farmer because crop choice is a technical decision only." }
        ],
        correctOptionId: "c",
        feedback: {
          correct: "Correct. Variety selection requires a documented fit among market preference, environmental adaptability, reliable information, and farmer knowledge.",
          incorrect: "A defensible decision balances market acceptability with local adaptability, verified product information, and farmer participation."
        }
      },
      {
        id: "final-8",
        prompt: "A farmer wants to maximise yield by switching to a high-potential hybrid, but the field has variable slope, moisture supply, and seasonal wind exposure. What is the most defensible advisory response?",
        options: [
          { id: "a", label: "Recommend the hybrid without reviewing the field because genetics determine yield alone." },
          { id: "b", label: "Assess the hybrid traits against the production objective and evaluate climatic, soil, and topographic risks before agreeing the variety and management plan." },
          { id: "c", label: "Assume that environmental conditions only affect open-pollinated varieties." },
          { id: "d", label: "Focus only on the slope and ignore moisture, wind, and seed characteristics." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. Yield potential depends on a fit among genetics, production objective, and interacting climate, soil, and topographic conditions.",
          incorrect: "A high-potential seed still needs a realistic match to environmental conditions and a management response to the field\u2019s key risks."
        }
      },
      {
        id: "final-9",
        prompt: "A vegetable field is entering flowering during a period of high humidity and strong hot winds. Which plan best protects yield potential?",
        options: [
          { id: "a", label: "Ignore the climate signals because flowering is determined only by seed genetics." },
          { id: "b", label: "Match irrigation to flowering needs, monitor humidity-related disease risk, and reduce damaging wind exposure with practical field protection." },
          { id: "c", label: "Stop all water applications so flowers adapt to the conditions." },
          { id: "d", label: "Remove crop supports and windbreaks to increase wind speed through the crop." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. Flowering is sensitive to water limitation, high humidity increases disease risk, and hot winds increase drying and physical stress; the response should address all three factors.",
          incorrect: "A defensible plan connects crop stage with water supply, humidity-related disease risk, and wind protection rather than relying on genetics alone."
        }
      },
      {
        id: "final-10",
        prompt: "A farmer proposes a highland-adapted variety for a low-lying, sloping field where runoff is already carrying soil toward a flood-prone area. What is the most defensible advisor response?",
        options: [
          { id: "a", label: "Plant the variety immediately and address erosion only if the crop fails." },
          { id: "b", label: "Verify elevation and local variety fit, map slope and water flow, then redesign the crop and bed layout with runoff and erosion controls." },
          { id: "c", label: "Ignore slope and flood exposure because only seed genetics affect crop yield." },
          { id: "d", label: "Use the lowest part of the field without checking drainage, runoff, or waterlogging risk." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. A defensible site decision combines elevation and variety fit with a map of slope, water flow, erosion risk, drainage, and appropriate layout controls.",
          incorrect: "Topographic interpretation should guide both crop-and-variety fit and the field layout, especially where slope, runoff, erosion, or flood exposure affect yield risk."
        }
      },
      {
        id: "final-11",
        prompt: "A field has bluish-grey soil in the rooting zone, weak root growth, and inconsistent nutrient response. What is the most defensible next advisor action?",
        options: [
          { id: "a", label: "Recommend more fertiliser immediately without inspecting physical or biological soil conditions." },
          { id: "b", label: "Assess the physical, chemical, and biological soil properties with the farmer, including drainage, structure, roots, pH, and soil life, before selecting a response." },
          { id: "c", label: "Assume colour alone proves the crop variety is wrong." },
          { id: "d", label: "Ignore the rooting zone and use only a crop price forecast." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. Bluish-grey soil can indicate poor drainage, but a defensible response integrates physical, chemical, and biological evidence before treatment.",
          incorrect: "Use the three soil-property lenses and involve the farmer in assessing drainage, roots, structure, chemistry, and soil life before deciding on a response."
        }
      },
      {
        id: "final-12",
        prompt: "A farmer\u2019s sloping vegetable field has bare soil, visible runoff, lower yield over time, and frequent traffic on wet beds. Which advisor plan best addresses the evidence?",
        options: [
          { id: "a", label: "Increase tillage on wet soil and remove residues so the field dries quickly." },
          { id: "b", label: "Use cover and mulch, improve slope-aware layout and runoff control, establish raised beds and paths, reduce wet-soil traffic, and add organic residues." },
          { id: "c", label: "Focus only on fertiliser price and ignore erosion and compaction signals." },
          { id: "d", label: "Leave the soil bare so the cause of degradation is easier to see." }
        ],
        correctOptionId: "b",
        feedback: {
          correct: "Correct. The plan addresses erosion, soil cover, water flow, compaction, and organic-matter decline with linked practical actions.",
          incorrect: "The evidence points to interacting erosion and compaction risks; use ground cover, sound layout, raised beds and paths, reduced wet-soil traffic, and organic residues."
        }
      },
      {
        id: "final-13",
        prompt: "A vegetable crop has yellowing first in older leaves, poor growth, and a soil test indicating low available nitrogen. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Treat the older-leaf pattern as a clue for a mobile nutrient issue, confirm root access and moisture conditions, then plan an evidence-led balanced nitrogen response." },
          { id: "b", label: "Assume every new-leaf symptom is caused by nitrogen and ignore the soil test." },
          { id: "c", label: "Apply several inputs without checking crop stage, moisture, or nutrient balance." },
          { id: "d", label: "Ignore the soil test because nutrient availability never affects crop performance." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. Nitrogen is mobile, so older-leaf symptoms can guide the question, but root access, moisture, crop stage, soil evidence, and balance still matter before action.",
          incorrect: "Use symptom position with soil-test, root-zone, moisture, and crop-stage evidence. Mobile-nutrient signs in older leaves are a clue, not a stand-alone diagnosis."
        }
      },
      {
        id: "final-14",
        prompt: "A tomato field has older-leaf margin yellowing, recent high crop removal, and a soil test showing low available potassium. Which next step is most defensible?",
        options: [
          { id: "a", label: "Treat the pattern as a potassium clue, verify root-zone and moisture conditions, and build an integrated plan that supplies potassium while reducing avoidable nutrient loss." },
          { id: "b", label: "Ignore the soil test because leaf symptoms always give a complete diagnosis." },
          { id: "c", label: "Apply nitrogen only, regardless of crop removal or potassium evidence." },
          { id: "d", label: "Assume low potassium can be corrected without considering source, timing, placement, or loss pathways." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The symptom, crop removal, and soil test point toward potassium, but an evidence-led response still checks root access and reduces loss risks.",
          incorrect: "Integrate symptom position, soil analysis, crop removal, root-zone conditions, source choice, and nutrient-loss prevention in the management decision."
        }
      },
      {
        id: "final-15",
        prompt: "A vegetable field has a confirmed low pH, high use of ammonium-based fertiliser, and declining nutrient response. Which advisor plan is most defensible?",
        options: [
          { id: "a", label: "Use the measured pH and soil context to obtain an appropriate liming recommendation, regulate acidifying fertiliser use, return residues, add organic matter, and protect soil cover while avoiding overliming." },
          { id: "b", label: "Apply the same lime rate to every field without considering pH, soil texture, or liming-material ENV." },
          { id: "c", label: "Increase ammonium fertiliser immediately and ignore residue, cover, and pH management." },
          { id: "d", label: "Use only a quick vinegar test as the basis for an exact high-rate liming decision." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. A defensible acid-soil response uses confirmed pH, soil context, a suitable liming calculation, reduced acidifying pressure, and complementary organic-matter and cover practices.",
          incorrect: "Acid-soil management requires confirmed pH, soil and lime-material context, careful rate selection, and practices that reduce recurring acidification rather than a one-step or universal rate."
        }
      },
      {
        id: "final-16",
        prompt: "A vegetable farm has declining infiltration, bare soil between crops, low organic matter, repeated disease problems, and a plan to plant carrots in heavy stony clay. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Assess physical, chemical, and biological soil health, then build a rotation, cover or mulch, organic-matter, reduced-disturbance, erosion-control, and crop-soil-fit plan." },
          { id: "b", label: "Increase tillage and leave soil bare so the field dries faster, while planting carrots without checking soil fit." },
          { id: "c", label: "Use a single fertiliser input and ignore structure, biology, crop rotation, cover, and local soil condition." },
          { id: "d", label: "Burn residues and choose seed without considering soil health or root-forming conditions." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan uses integrated soil-health evidence and combines cover, rotation, organic matter, disturbance reduction, erosion control, and crop-soil fit.",
          incorrect: "The evidence points to a soil-health plan that assesses all three soil components and builds functions through cover, rotation, organic matter, reduced disturbance, erosion control, and locally adapted crop choice."
        }
      },
      {
        id: "final-17",
        prompt: "An advisor needs a soil test for a vegetable farm with a fertilised headland, a compost pile, a sloping field section, and a flatter section with different crop history. Which plan is most defensible?",
        options: [
          { id: "a", label: "Map and separate the distinct homogeneous areas, avoid atypical locations, collect multiple subsamples at a recorded root-zone depth, prepare clean composites, and label their crop and management histories." },
          { id: "b", label: "Take a single sample from the fertilised headland and apply the result to the whole farm." },
          { id: "c", label: "Mix soil from all depths, the compost pile, and every field section into one unlabelled bag." },
          { id: "d", label: "Test only after harvest, without recording previous crops, fertiliser, lime, slope, or erosion information." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan protects representativeness by separating decision areas, avoiding localised bias, standardising depth, using composites, and preserving the management context for interpretation.",
          incorrect: "A usable soil test begins with a mapped decision area, representative distributed subsamples at a recorded depth, clean preparation, and a label that preserves crop and management history."
        }
      },
      {
        id: "final-18",
        prompt: "A vegetable-transplant batch has weak roots, elongated stems, uneven vigour, and a nursery enclosure with gaps in its insect net. Which advisor plan is most defensible?",
        options: [
          { id: "a", label: "Improve spacing and line sowing, prepare and protect the growing medium, use raised drainage and appropriate rain-sun protection, repair the net barrier, and reassess root quality before transplanting." },
          { id: "b", label: "Transplant immediately because canopy colour is the only seedling-quality measure." },
          { id: "c", label: "Leave gaps in the net, crowd seedlings further, and rely on visible virus symptoms to identify all problems." },
          { id: "d", label: "Move the nursery into permanent dense shade and remove drainage so stress cannot occur." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan addresses root quality, orderly nursery conditions, moisture management, protective structure, insect exclusion, and a readiness check before field establishment.",
          incorrect: "Weak roots, elongation, uneven vigour, and gaps in exclusion require a linked nursery-improvement plan before transplanting\u2014not a rushed field move or a single input."
        }
      },
      {
        id: "final-19",
        prompt: "An open-field tomato nursery is densely sown in a low, weedy bed. Emerging seedlings remain under an opaque cover, and the grower plans to pull them into a dry field at midday. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Rebuild the plan around a weed-free, well-drained raised bed and thin rows; remove opaque cover at emergence; harden seedlings; pre-water nursery and field; then transplant carefully in lower-stress conditions." },
          { id: "b", label: "Leave the nursery crowded and covered, then pull all seedlings at midday because fast transplanting prevents shock." },
          { id: "c", label: "Increase evening irrigation in the poorly drained bed and transplant broken seedlings to avoid wasting seed." },
          { id: "d", label: "Ignore shading, drainage, root handling, and timing because bare-root seedlings establish without management." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan corrects dense sowing, site and drainage risks, low-light stretching, inadequate hardening, dry root-zone contact, and high-stress transplant timing.",
          incorrect: "Open-field seedling quality depends on a connected approach to site and bed design, thin sowing, cover management, hardening, careful roots, water, and transplant timing."
        }
      },
      {
        id: "final-20",
        prompt: "A cellular cucurbit nursery uses dry, unsterilised compacted media, long pre-germinated roots are bent upward in each cell, and seedlings are moved directly from shade to a hot field. Which advisor plan is most defensible?",
        options: [
          { id: "a", label: "Prepare a moist, balanced and sterilised medium, fill cells without compaction, sow just-emerging radicles downward, manage protected germination, then harden seedlings before checking quality and transplanting." },
          { id: "b", label: "Keep the medium dry during heating, pack it tightly, delay sowing until roots are long, and avoid hardening so leaves stay soft." },
          { id: "c", label: "Add several seeds to each cell at arbitrary depth and use transplant date alone to decide readiness." },
          { id: "d", label: "Treat brown roots and yellow leaves as normal if seedlings are tall enough to move immediately." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan links media quality, careful cellular sowing, appropriate pre-germination, protected emergence, hardening, and multi-signal readiness assessment.",
          incorrect: "Cellular seedling quality depends on a balanced moist sterilised medium, uncompressed cells, correctly handled emerging radicles, protected germination, hardening, and root-shoot quality checks."
        }
      },
      {
        id: "final-21",
        prompt: "A grower orders seed without checking lot information, soaks coated seed, counts only the target plants without a replacement allowance, and fills a nursery with saline compacted medium. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Verify label, source, storage, germination, and treatment information; preserve coated-seed treatment; compute layout-based seedling needs with an allowance; and select porous, water-holding, disease-free, non-saline media with an appropriate protected nursery method." },
          { id: "b", label: "Use packet appearance, soak every seed, order exactly one seedling per intended plant, and rely on fertiliser to correct unsuitable medium." },
          { id: "c", label: "Ignore crop layout, expected losses, media quality, seed treatment, and nursery protection until field problems occur." },
          { id: "d", label: "Choose all inputs only by lowest price, regardless of crop target, seed traceability, planting geometry, and root conditions." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response links traceable seed quality, correct treatment handling, realistic field-layout calculation, media function, method choice, and protection before production begins.",
          incorrect: "Defensible seedling planning integrates seed verification, coated-seed handling, field-layout and replacement calculations, appropriate media, a suitable method, and protected nursery conditions."
        }
      },
      {
        id: "final-22",
        prompt: "A vegetable field has a weedy, uneven surface, poor rainy-season drainage, loose plastic mulch with heat pockets, and cucurbit seed ready before trellis materials arrive. Which advisor plan is most defensible?",
        options: [
          { id: "a", label: "Complete the site and soil review, clear weeds before seed set, level and form raised beds with drainage, install mulch snugly on prepared soil, and make the trellis ready before transplanting cucurbits." },
          { id: "b", label: "Plant immediately, leave the field uneven, retain loose mulch, and wait until vines crawl on the soil before seeking trellis materials." },
          { id: "c", label: "Remove drainage canals, burn used plastic in the field, and use crop price alone to decide bed layout." },
          { id: "d", label: "Rely on fertiliser to correct waterlogging, mulch installation, field layout, and unsupported vines after planting." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan connects field appraisal, clearing, bed and drainage design, sound mulch installation, and timely crop-specific trellising before preventable stresses are transferred to the crop.",
          incorrect: "A defensible field plan addresses site and soil evidence, clearing, raised beds and drainage, mulch-installation quality, and trellis timing together\u2014before crop establishment."
        }
      },
      {
        id: "final-23",
        prompt: "A grower plans to transplant dry, unhardened tray seedlings at midday into a field whose mulch, holes, and trellises are incomplete. The grower also plans to bury cotyledons and set roots directly on fertiliser. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Finish field preparation; water seedlings and bed; harden seedlings; transplant in lower sun; remove tray plants from below with stem support; plant at the same level with cotyledons exposed; and keep roots separated from fertiliser." },
          { id: "b", label: "Proceed at midday because transplant shock has no relationship to hardening, heat, water, root handling, or field readiness." },
          { id: "c", label: "Bury cotyledons, break root blocks, and place fertiliser directly against roots to increase early uptake." },
          { id: "d", label: "Delay all monitoring until late season, even if plants wilt and missing stands develop immediately." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan links field readiness, moisture, hardening, low-stress timing, careful removal, correct depth, cotyledon protection, and safe nutrient placement.",
          incorrect: "Successful transplanting is a system: prepare field and seedling, harden and water, choose lower heat, protect the root block and cotyledons, prevent fertiliser burn, and monitor the early stand."
        }
      },
      {
        id: "final-24",
        prompt: "A sandy vegetable field receives long, heavy irrigation events, then dries out before flowering. In the rainy period, drainage canals are blocked, and the grower proposes untreated wastewater as a backup source. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Use smaller, more frequent applications guided by root-zone moisture; protect the root-zone water-air balance; conserve water with mulch and catchment; open drainage canals in wet periods; and exclude untreated wastewater from irrigation." },
          { id: "b", label: "Continue heavy infrequent irrigation on sand, leave drainage blocked, and use untreated wastewater whenever irrigation is scarce." },
          { id: "c", label: "Ignore soil texture, critical flowering demand, waterlogging, and water quality because all crops use water in the same way." },
          { id: "d", label: "Apply more water in every season without checking moisture, root health, climate, soil type, or drainage." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan integrates sandy-soil scheduling, root-zone balance, dry-season conservation, wet-season drainage, and water-quality safeguards.",
          incorrect: "A defensible water plan adapts to soil, crop stage, moisture, climate, and season while protecting roots from saturation, reducing leaching, maintaining drainage, and excluding untreated wastewater."
        }
      },
      {
        id: "final-25",
        prompt: "A farmer grows vegetables under plastic mulch on a hot, dry site. The water source has debris, labour is limited, and the grower is considering low-capital furrow irrigation because it is familiar. Which advisor recommendation is most defensible?",
        options: [
          { id: "a", label: "Compare practical furrow and drip options against soil, slope, water supply and quality, crop, field size, labour, cost, and maintenance; where drip is selected, protect it with clean water, correct design, and maintenance because plastic mulch and dry heat favour targeted delivery." },
          { id: "b", label: "Choose furrow automatically because familiarity removes all drainage, water-use, and crop-management risks." },
          { id: "c", label: "Install drip without checking debris, filtration, design, maintenance knowledge, labour, or whether the farmer can operate it." },
          { id: "d", label: "Use one irrigation system for every field without considering crop stage, water stress, topography, mulch, or farmer capacity." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The recommendation compares systems with field and farmer evidence, recognises plastic-mulch conditions, and addresses the clean-water and maintenance requirements that make drip performance reliable.",
          incorrect: "System choice must combine agronomy and feasibility: assess land, water quality and supply, crop, mulch, system efficiency, labour, cost, skill, design, and maintenance before recommending an improvement."
        }
      },
      {
        id: "final-26",
        prompt: "A new drip system wets plants close to the tank but lines at the far end remain dry. The water source is silty, filters are rarely cleaned, line ends are never flushed, and pressure is never measured. Which advisor response is most defensible?",
        options: [
          { id: "a", label: "Check pump and zone design, water quality and filtration, pressure and far-end flow, flush line ends, inspect emitters and soil wetting, repair leaks, and keep a maintenance record before changing the irrigation schedule." },
          { id: "b", label: "Increase the run time without inspecting filtration, pressure, clogs, far-end flow, leaks, or uneven wetting." },
          { id: "c", label: "Remove filters and leave the line ends closed permanently so debris remains in the system." },
          { id: "d", label: "Treat all maintenance chemicals as universal recipes without checking safety requirements, labels, water source, or equipment guidance." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan investigates the full cause of nonuniform delivery and uses prevention-focused filtration, flushing, pressure, flow, wetting, leak, and record checks.",
          incorrect: "Correcting drip nonuniformity requires diagnostic checks from water source and pump capacity through filtration, pressure, far-end flow, emitters, leaks, and actual soil wetting\u2014not simply longer run time."
        }
      },
      {
        id: "final-27",
        prompt: "A grower has low soil potassium, applies large nitrogen doses throughout the crop cycle, and broadcasts the same fertiliser product at the same rate in every field. How should the advisor revise the plan?",
        options: [
          { id: "a", label: "Use soil NPK and pH evidence, crop uptake and removal, crop stage, root-zone conditions, and label analysis to correct the limiting factor and apply the right source, rate, time, and place with suitable placement." },
          { id: "b", label: "Increase nitrogen further because it will automatically resolve potassium limitation, soil constraints, and application inefficiency." },
          { id: "c", label: "Ignore the soil test and keep one universal schedule because crop stage and nutrient antagonism do not affect uptake." },
          { id: "d", label: "Choose fertiliser only by bag price and apply it without checking source quality, nutrient content, crop demand, root access, or loss pathways." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The revision identifies the limiting condition and integrates soil, crop, source, rate, timing, placement, and root-zone evidence through the 4Rs.",
          incorrect: "A defensible fertilisation plan begins with soil and crop evidence, corrects the limiting factor, interprets nutrient analysis, and applies the right source, rate, time, and place rather than repeating a universal product schedule."
        }
      },
      {
        id: "final-28",
        prompt: "A cucurbit field has vines crawling on wet soil, crowded canopy, low fruit set, deformed fruit, and damaged fruit touching the ground. Which integrated field-care response is most defensible?",
        options: [
          { id: "a", label: "Install or strengthen timely support, train vines with suitable materials, prune hygienically for airflow and access, assess flowers, pollinators, water, heat, density, and nutrient balance before manual pollination, and use fruit support to protect market quality." },
          { id: "b", label: "Delay trellising and training until vines block field access, then prune wet plants with dirty tools and leave cuttings below the crop." },
          { id: "c", label: "Apply more nitrogen immediately and assume it will correct every pollination, canopy, fruit-quality, and support problem." },
          { id: "d", label: "Hand-pollinate every flower without checking crop conditions, then leave fruit in contact with soil because support does not affect quality." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response connects crop support, hygienic canopy care, diagnostic pollination management, fruit support, and underlying water and nutrient conditions.",
          incorrect: "High-quality field care is integrated: support and train the crop early, prune hygienically, diagnose fruit-set constraints before manual pollination, protect fruit from soil contact, and manage water and nutrition alongside crop structure."
        }
      },
      {
        id: "final-29",
        prompt: "A harvest team picks vegetables at an inconsistent maturity, drops produce into rough containers, leaves crates in direct sun and soil contact, mixes damaged produce with sound produce, and uses livestock-affected pond water for cleaning. Which corrective plan is most defensible?",
        options: [
          { id: "a", label: "Set crop- and market-specific maturity standards; harvest at an appropriate cool period; use clean sharp tools and food-grade containers; move produce to shade; sort out damage; select commodity-suitable cooling; and protect food safety through safe water, clean equipment, pre-harvest interval compliance, and separation from soil and animal contamination." },
          { id: "b", label: "Increase harvest speed while keeping the same maturity, rough handling, sun exposure, damaged-produce mixing, and unsafe water source." },
          { id: "c", label: "Rely on a later treatment to correct every field injury, contamination risk, maturity inconsistency, and heat-loading problem." },
          { id: "d", label: "Leave produce on soil until all picking is finished, then grade damaged and sound produce together for a uniform market class." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The plan connects market-ready maturity, gentle harvest, shade, sorting, crop-suitable cooling, and food-safety controls across the complete post-harvest chain.",
          incorrect: "Post-harvest loss prevention is cumulative. Control maturity, timing, harvest injury, field heat, containers, sorting, cooling, water and equipment hygiene, pesticide intervals, and contamination risks from the start."
        }
      },
      {
        id: "final-30",
        prompt: "A grower reports yellowing and stunting in patches after changing irrigation and applying a new chemical input. Which advisory response is most defensible?",
        options: [
          { id: "a", label: "Inspect affected parts, whole plants and roots, group patterns, severity, crop stage, water and chemical history, soil and climate context, and possible signs; compare biotic and abiotic causes, state uncertainty, apply IPM, seek support if needed, and set prevention and monitoring actions." },
          { id: "b", label: "Diagnose a virus from yellowing alone and recommend a product without checking roots, patterns, irrigation, chemical history, or legal requirements." },
          { id: "c", label: "Ignore the new irrigation and chemical history because field operations cannot influence plant symptoms." },
          { id: "d", label: "Apply the same intervention to every plant problem without considering severity, distribution, beneficial insects, mode of action, prevention, or feedback." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response uses the source\u2019s field-diagnosis process of elimination, gathers evidence at plant and field scales, compares cause categories, and links a qualified diagnosis to IPM and prevention.",
          incorrect: "Yellowing and stunting have multiple possible causes. Gather plant, root, field-pattern, history, water, input, soil, climate, and symptom-sign evidence before making an IPM-aligned, legally compliant, and preventively useful recommendation."
        }
      },
      {
        id: "final-31",
        prompt: "A crop has spreading wilt and leaf spots during persistent wet conditions. The grower wants to select a product immediately. Which response best reflects an evidence-led disease-management plan?",
        options: [
          { id: "a", label: "Scout symptoms, signs, roots, incidence, patterns, crop and water history, and abiotic look-alikes; identify the likely cause category with support or testing when needed; then combine sanitation, drainage and canopy management, clean material, rotation or resistance where suitable, IPM, and only legally registered label-directed crop protection if justified." },
          { id: "b", label: "Assume every wet-weather wilt and spot is identical, ignore diagnosis and prevention, and apply any available product without checking crop registration or label requirements." },
          { id: "c", label: "Keep infected debris, work in wet crops with uncleaned tools, and rely on a later treatment to reverse every spread pathway." },
          { id: "d", label: "Treat viral, bacterial, fungal, water-mould, nematode, and abiotic problems exactly the same because cause category does not affect prevention or management." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response verifies the cause category, manages wet-condition disease drivers and spread pathways, uses prevention and IPM, and treats legal label-directed crop protection as one justified component rather than the whole plan.",
          incorrect: "Disease management starts with a qualified diagnosis. Use symptoms, signs, pattern, field context, and support or testing to identify likely causes, then integrate prevention, sanitation, water and canopy management, resistant material, rotation, IPM, and lawful label-directed action where justified."
        }
      },
      {
        id: "final-32",
        prompt: "A tomato field has curled, yellowing new leaves, whiteflies on leaf undersides, weeds along the border, and several plants with virus-like symptoms. Yellow sticky traps are also catching beneficial insects. Which advisory response best reflects the source\u2019s insect-pest and mite management framework?",
        options: [
          { id: "a", label: "Confirm and record the pest stage, symptoms, crop part, distribution, host weeds, and natural enemies; remove virus-symptomatic plants and weed hosts where appropriate; use sanitation, reflective mulch or netting, target-aware trapping, and biological conservation; then use only technically justified, locally lawful, label-directed crop protection within IPM." },
          { id: "b", label: "Ignore the vector and virus evidence because visible feeding injury is limited, keep symptomatic plants and weeds, and continue any trap regardless of beneficial-insect capture." },
          { id: "c", label: "Assume every curled leaf is nutritional, omit field scouting and pest identification, and select a product without checking crop registration, label, non-target effects, or sanitation." },
          { id: "d", label: "Treat whiteflies, aphids, thrips, caterpillars, beetles, mites, and disease symptoms with one identical action because pest biology and vector risk do not change management." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response combines evidence-led vector diagnosis with removal of infection sources and host weeds where appropriate, sanitation, exclusion, target-aware trapping, natural-enemy protection, and lawful label-directed IPM.",
          incorrect: "The source requires a pest- and context-specific IPM plan. Verify the pest and symptoms, remove virus sources and host weeds where appropriate, use barriers and target-aware traps without disregarding beneficial insects, and treat crop-protection action as a justified lawful component rather than the entire strategy."
        }
      },
      {
        id: "final-33",
        prompt: "A brassica field has early caterpillar feeding, uneven weed pressure, crowded plants, a history of heavy broad-spectrum spraying, and few visible natural enemies. The grower asks for an immediate chemical recommendation. Which response best reflects the source\u2019s integrated pest-management framework?",
        options: [
          { id: "a", label: "Scout and quantify damage, pest stage, plant parts, distribution, weeds, spacing, water, and natural enemies; improve sanitation, spacing, weed and crop-residue management, and crop conditions; select target-appropriate physical, mechanical, or biological options such as Bt for small caterpillars where suitable; then consider only a registered, selective, label-directed chemical last if justified, and review the outcome." },
          { id: "b", label: "Apply a broad-spectrum chemical immediately without identifying the caterpillar stage, mapping the field, checking crop conditions, considering biological options, or protecting beneficial organisms." },
          { id: "c", label: "Ignore weeds, crowding, crop residues, natural enemies, pest stage, and field pattern because chemical control makes prevention and monitoring unnecessary." },
          { id: "d", label: "Use any available product at an arbitrary dose without checking target effectiveness, registration, hazard class, protective clothing, pre-harvest interval, environmental precautions, or follow-up." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response follows prevention, monitoring, target-specific intervention, biological conservation, and carefully constrained, lawful last-resort chemical stewardship followed by evaluation.",
          incorrect: "The source treats IPM as an observation-analysis-decision process. Diagnose and quantify the field problem, reduce pest-conducive conditions, protect or use biological control, choose target-specific actions, and reserve lawful label-directed chemicals for a justified last step that is reviewed afterward."
        }
      },
      {
        id: "final-34",
        prompt: "A grower wants to spray an unlabeled leftover product on tomatoes during a hot, windy afternoon with rain expected later. The sprayer is leaking, has not been calibrated, and will be filled beside a drainage ditch. The grower plans to use a food cup for measuring and no protective clothing. Which advisory response is most defensible?",
        options: [
          { id: "a", label: "Do not use the unlabeled product. First verify the crop problem and IPM alternatives; select only a locally registered, labelled product that fits the crop and verified target; read crop, dose, PHI, hazard, PPE, environmental, storage, expiry, and mode-of-action instructions; repair and calibrate the sprayer; mix away from water with PPE and dedicated measuring tools; apply only in suitable weather with target coverage and drift control; then clean, record, and review the outcome." },
          { id: "b", label: "Use the leftover product immediately because hot wind and near-term rain improve coverage, the ditch provides convenient mixing water, and labels, PPE, calibration, crop registration, PHI, and target fit are optional." },
          { id: "c", label: "Increase the dose until control is visible, measure with the food cup, and spray through a leaking uncalibrated nozzle because safety and residue risks only matter after harvest." },
          { id: "d", label: "Choose any broad-spectrum product before identifying the problem, use it regardless of mode of action or beneficial insects, and repeat it without reviewing weather, equipment, coverage, resistance, or outcome." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response protects the grower, consumers, water, crop, beneficial organisms, and future control options through IPM, label literacy, legal product fit, PPE, dedicated measurement, equipment safety, weather-aware application, and review.",
          incorrect: "Responsible pesticide stewardship starts before mixing: verify the problem and alternatives, use only a labelled legal crop-target fit, follow the label and PHI, protect people and water, maintain and calibrate equipment, select safe weather and coverage, and review the result within IPM."
        }
      },
      {
        id: "final-35",
        prompt: "A direct-seeded tomato field has patchy early-season weeds, flowering purslane along a watercourse, grass-like plants with triangular stems, and a few persistent nutsedge patches. The grower proposes a broad herbicide spray in wind without identifying weeds or checking the sprayer. Which response is most defensible?",
        options: [
          { id: "a", label: "Scout and map the weeds, density, crop stage, edges, flowering and seed-set risk, and pest or disease-host context; classify the sedge and other weeds; protect the crop during its critical interference period; combine timely hand removal, mulch, tuber-aware follow-up, cultural or biological options where suitable, and use a herbicide only if justified with a registered label-directed crop-target fit, PPE, maintained equipment, and drift control." },
          { id: "b", label: "Apply the broad herbicide immediately because weed type, crop stage, flower and seed risk, tubers, alternative-host role, wind, nozzle, pressure, registration, and equipment condition do not affect responsible management." },
          { id: "c", label: "Cut all visible tops once, leave tubers and flowering weeds in place, and avoid further scouting because any short-term clean appearance proves long-term control." },
          { id: "d", label: "Wait until harvest before controlling weeds because early competition and weed density cannot affect tomato yield, crop care, pest risk, or water management." }
        ],
        correctOptionId: "a",
        feedback: {
          correct: "Correct. The response uses source-grounded scouting, crop-stage timing, identification, reproduction and regrowth evidence, integrated controls, and responsible herbicide safeguards.",
          incorrect: "Integrated weed management starts with identification, crop-stage and density evidence, and prevention of seed or tuber persistence. Use physical, cultural, or biological controls where suitable; when herbicide is justified, follow the legal label, PPE, equipment, weather, and drift safeguards."
        }
      }
    ]
  }
};
function getLessonById(lessonId) {
  return cropAdvisorCourse.modules.flatMap((module) => module.lessons).find((lesson) => lesson.id === lessonId);
}
function getModuleForLesson(lessonId) {
  return cropAdvisorCourse.modules.find(
    (module) => module.lessons.some((lesson) => lesson.id === lessonId)
  );
}
function getAssessmentById(assessmentId) {
  if (cropAdvisorCourse.finalAssessment.id === assessmentId) {
    return cropAdvisorCourse.finalAssessment;
  }
  return cropAdvisorCourse.modules.map((module) => module.assessment).find((assessment) => assessment.id === assessmentId);
}
function getModuleForAssessment(assessmentId) {
  return cropAdvisorCourse.modules.find(
    (module) => module.assessment.id === assessmentId
  );
}

// shared/extendedFieldSimulations.ts
var extendedFieldSimulations = {
  "diagnosis-pattern-triage": {
    id: "diagnosis-pattern-triage",
    moduleId: "crop-observation",
    title: "Simulation: Separate a crop pattern from a diagnosis",
    context: "After transplanting, a vegetable block develops yellowing in a low corner and scattered weaker plants along a wheel track. A grower calls it a disease and asks for an immediate product. Root-zone checks have not yet been made, the irrigation change was recent, and unaffected comparison plants are available nearby.",
    decisionPrompt: "Choose the next evidence step that preserves competing explanations and avoids turning a visible pattern into a diagnosis.",
    evidenceChecklist: ["Affected and unaffected comparison plants", "Distribution, low-area and wheel-track pattern", "Roots, root-zone moisture, and soil condition", "Recent irrigation, weather, and field-operation history"],
    reflectionPrompt: "What observation would weaken your leading explanation, and what would trigger qualified referral?",
    questions: [
      { id: "triage-q1", prompt: "What should be recorded before naming a cause?", options: [{ id: "a", label: "Only the leaf colour" }, { id: "b", label: "The pattern, comparison plants, root-zone condition, and relevant recent changes" }, { id: "c", label: "The product the grower expects" }, { id: "d", label: "A diagnosis label without a map" }], correctOptionId: "b", feedback: "The pattern and contrasting plants can test several explanations. A leaf symptom alone cannot distinguish water, soil, operational, nutrient, or disease causes." },
      { id: "triage-q2", prompt: "Which next step is most defensible?", options: [{ id: "a", label: "Guarantee disease and recommend a product" }, { id: "b", label: "Compare roots and soil conditions across zones, document recent changes, and state the current uncertainty" }, { id: "c", label: "Ignore the low corner because a few plants are weak elsewhere" }, { id: "d", label: "Wait without taking a record" }], correctOptionId: "b", feedback: "A comparison and contextual record can reduce uncertainty safely before any intervention is considered." },
      { id: "triage-q3", prompt: "What makes the follow-up decision reviewable?", options: [{ id: "a", label: "A promise that the crop will recover" }, { id: "b", label: "A stated recheck indicator and condition for revising or referring the explanation" }, { id: "c", label: "A single photograph without notes" }, { id: "d", label: "A product brand name" }], correctOptionId: "b", feedback: "A qualified field decision names what will be rechecked and what evidence would change the current explanation." }
    ]
  },
  "irrigation-source-performance-decision": {
    id: "irrigation-source-performance-decision",
    moduleId: "irrigation-systems",
    title: "Simulation: Check source-to-field delivery before changing irrigation",
    context: "An irrigation system delivers uneven water after a source change. Operators report lower pressure late in the run, sediment is visible near the intake, and one management zone dries faster than another. The grower asks to extend all irrigation runs without checking source, filter, pressure, or distribution.",
    decisionPrompt: "Trace evidence from the source through delivery to the root zone before deciding whether schedule, maintenance, or system conditions need attention.",
    evidenceChecklist: ["Source condition and intake observations", "Filter or maintenance state", "Pressure and delivery comparison points", "Root-zone and crop response by management zone"],
    reflectionPrompt: "Which linked observation would show whether a longer run solves the cause or only changes the symptom?",
    questions: [
      { id: "source-q1", prompt: "Why is extending every run not the strongest first response?", options: [{ id: "a", label: "Run time never affects crops" }, { id: "b", label: "Uneven delivery may arise from source, filtration, pressure, or distribution conditions that need evidence first" }, { id: "c", label: "Sediment always improves irrigation" }, { id: "d", label: "All zones must remain dry" }], correctOptionId: "b", feedback: "A schedule change can worsen wet areas while leaving source-to-field delivery causes unresolved." },
      { id: "source-q2", prompt: "What comparison best supports a reviewable decision?", options: [{ id: "a", label: "Only the time the pump operated" }, { id: "b", label: "Source, filter, pressure, delivery point, root-zone response, and zone pattern observations" }, { id: "c", label: "The grower\u2019s preferred duration only" }, { id: "d", label: "A general note that water was applied" }], correctOptionId: "b", feedback: "Connected evidence allows the learner to test where delivery changes and whether crop-zone conditions respond." },
      { id: "source-q3", prompt: "When should design or technical support be considered?", options: [{ id: "a", label: "Whenever a system has a hose" }, { id: "b", label: "When source-to-field evidence indicates a condition beyond the learner\u2019s competence or authority to assess safely" }, { id: "c", label: "Only after changing every setting repeatedly" }, { id: "d", label: "Never; all systems have universal settings" }], correctOptionId: "b", feedback: "System design and technical decisions require suitable evidence and competent support; the course does not supply universal specifications." }
    ]
  },
  "nutrient-evidence-and-loss-risk": {
    id: "nutrient-evidence-and-loss-risk",
    moduleId: "nutrient-management",
    title: "Simulation: Protect nutrient value under changing field conditions",
    context: "A vegetable grower sees uneven green colour after heavy rain and proposes applying a routine nutrient input across every zone. One area has compacted soil and poor root exploration, another appears healthy, and a recent soil result is available but sample zones are unclear.",
    decisionPrompt: "Use crop, soil, water, sampling, and loss-risk evidence to identify what needs verification before an input decision.",
    evidenceChecklist: ["Sample-zone and laboratory-context check", "Crop stage and healthy versus affected comparison", "Root access, compaction, water, and recent rainfall evidence", "Source, timing, placement, and review assumptions"],
    reflectionPrompt: "Which uncertainty must be resolved before you can claim a nutrient response is the appropriate explanation?",
    questions: [
      { id: "nutrient-q1", prompt: "What does the healthy-zone comparison suggest?", options: [{ id: "a", label: "Every zone needs an identical response" }, { id: "b", label: "Root access, water, or sample-zone conditions may explain part of the variation before nutrient need is assumed" }, { id: "c", label: "Laboratory context is irrelevant" }, { id: "d", label: "Colour alone confirms a deficiency" }], correctOptionId: "b", feedback: "Contrasting zones can reveal a root-zone or sampling-context constraint that a blanket response may not address." },
      { id: "nutrient-q2", prompt: "Which evidence-led next step is strongest?", options: [{ id: "a", label: "Confirm sample context, compare zones and root conditions, review rainfall risk, then define the evidence needed for a current plan" }, { id: "b", label: "Apply an arbitrary amount before observing roots" }, { id: "c", label: "Treat the lab value as universal across the field" }, { id: "d", label: "Ignore placement and timing" }], correctOptionId: "a", feedback: "Nutrient management connects sample quality, crop demand, soil-water conditions, and current source/timing information rather than assuming one cause." },
      { id: "nutrient-q3", prompt: "What remains outside this simulation\u2019s authority?", options: [{ id: "a", label: "Comparing evidence by zone" }, { id: "b", label: "Selecting a product or rate without current local laboratory, label, and authorised guidance" }, { id: "c", label: "Recording a recheck trigger" }, { id: "d", label: "Stating uncertainty" }], correctOptionId: "b", feedback: "The course supports evidence-led planning, not unsupported product, rate, or legal recommendations." }
    ]
  },
  "harvest-traceability-handoff": {
    id: "harvest-traceability-handoff",
    moduleId: "harvesting-and-post-harvest-handling",
    title: "Simulation: Prevent quality loss at the harvest hand-off",
    context: "Two harvest teams combine produce from different field zones into unlabelled containers. One team uses clean shaded staging; the other leaves filled containers in direct sun while waiting for transport. A buyer reports inconsistent quality but no handling record identifies the hand-off where loss occurred.",
    decisionPrompt: "Protect crop quality by linking harvest evidence, container identity, handling conditions, and review of the weak hand-off.",
    evidenceChecklist: ["Maturity and quality criteria", "Container condition and lot or zone identity", "Shade, timing, handling, and transport observations", "Quality outcome, rejection, or follow-up evidence"],
    reflectionPrompt: "Which record would allow a later reviewer to distinguish field-quality variation from preventable handling loss?",
    questions: [
      { id: "handoff-q1", prompt: "What is the main traceability gap?", options: [{ id: "a", label: "Containers have no colour code" }, { id: "b", label: "Produce from different zones and handling conditions cannot be linked to a recorded hand-off" }, { id: "c", label: "Harvest teams are never relevant" }, { id: "d", label: "Buyer feedback should be ignored" }], correctOptionId: "b", feedback: "A usable record links crop/zone, container, handling conditions, and outcome so that loss points can be reviewed." },
      { id: "handoff-q2", prompt: "Which immediate improvement is most defensible?", options: [{ id: "a", label: "Keep containers in sun until transport is ready" }, { id: "b", label: "Use clean identifiable containers, move produce to suitable shade promptly, and record the hand-off condition" }, { id: "c", label: "Mix all lots to hide variation" }, { id: "d", label: "Rely on downstream sorting alone" }], correctOptionId: "b", feedback: "Gentle, traceable handling and prompt protection preserve options for quality review; sorting cannot restore avoidable heat or handling injury." },
      { id: "handoff-q3", prompt: "What should prompt a revision of the handling sequence?", options: [{ id: "a", label: "A documented quality or rejection pattern tied to a specific hand-off" }, { id: "b", label: "A calendar date alone" }, { id: "c", label: "A belief that all produce is identical" }, { id: "d", label: "The absence of any record" }], correctOptionId: "a", feedback: "The decision becomes reviewable when quality outcomes can be compared with the recorded handling sequence." }
    ]
  },
  "pest-beneficial-evidence-decision": {
    id: "pest-beneficial-evidence-decision",
    moduleId: "insect-pests-and-mites-identification-and-management",
    title: "Simulation: Count pest and beneficial evidence before control",
    context: "Leaf curling is visible on a few edge rows. Sticky traps show insects, but the sample route is inconsistent and natural enemies are present on several plants. The crop is near a sensitive stage and the grower wants a product recommendation before the target, pattern, incidence, or beneficial evidence is clarified.",
    decisionPrompt: "Use repeatable scouting to distinguish injury, pest evidence, beneficial evidence, and uncertainty before any control decision.",
    evidenceChecklist: ["Repeatable sample unit and route", "Injury and pest-stage observation", "Beneficial organisms and non-target context", "Incidence, pattern, crop stage, and recheck boundary"],
    reflectionPrompt: "What observation would justify changing from continued scouting to a constrained, authorised escalation discussion?",
    questions: [
      { id: "beneficial-q1", prompt: "What is missing from the current evidence?", options: [{ id: "a", label: "A crop name" }, { id: "b", label: "A repeatable sample route that records pest, injury, beneficial, incidence, and pattern evidence" }, { id: "c", label: "A stronger product" }, { id: "d", label: "A promise of control" }], correctOptionId: "b", feedback: "A trap observation alone cannot substitute for repeatable field evidence about pest pressure, injury, beneficials, and distribution." },
      { id: "beneficial-q2", prompt: "Which response best protects decision quality?", options: [{ id: "a", label: "Map and repeat scouting, retain beneficial observations, address conducive conditions where appropriate, and set a recheck" }, { id: "b", label: "Treat every edge row immediately without confirming the target" }, { id: "c", label: "Ignore natural enemies because they are insects" }, { id: "d", label: "Stop observing once traps contain insects" }], correctOptionId: "a", feedback: "Quantified, repeatable scouting preserves beneficial evidence and supports prevention-led IPM before escalation is considered." },
      { id: "beneficial-q3", prompt: "What boundary must remain explicit?", options: [{ id: "a", label: "Any insect observation automatically determines a treatment" }, { id: "b", label: "Product decisions require verified target, current local conditions, lawful crop-target fit, label direction, and authorised guidance" }, { id: "c", label: "Beneficials should never be recorded" }, { id: "d", label: "Crop stage does not matter" }], correctOptionId: "b", feedback: "The simulation does not create a universal threshold or prescription; lawful escalation requires current evidence and authorised sources." }
    ]
  },
  "soil-protection-runoff-decision": {
    id: "soil-protection-runoff-decision",
    moduleId: "soil-degradation-and-management",
    title: "Simulation: Protect a vulnerable slope before the next rain",
    context: "A vegetable field has a bare traffic lane running downslope toward a drainage edge. Recent irrigation left visible surface movement in the lower section, and rain is forecast. The grower proposes adding a routine input immediately, but no one has mapped the runoff pathway or compared covered and bare areas.",
    decisionPrompt: "Use cover, slope, water movement, field access, and timing evidence to frame a protective response and a review trigger.",
    evidenceChecklist: ["Slope, bare-area, and runoff-pathway observation", "Covered and uncovered comparison points", "Irrigation and forecast context", "Access, drainage-edge, and practical follow-up conditions"],
    reflectionPrompt: "What observation would show that soil movement risk has changed, and when would you seek site-specific authorised support?",
    questions: [
      { id: "soil-protection-q1", prompt: "What should be recorded before choosing a protective action?", options: [{ id: "a", label: "Only the crop name" }, { id: "b", label: "Bare and covered areas, slope, water pathway, recent water conditions, and the drainage edge" }, { id: "c", label: "A universal input rate" }, { id: "d", label: "The preferred machinery brand" }], correctOptionId: "b", feedback: "A protective decision needs a mapped field context. Cover, slope, water movement, and the receiving area help identify the risk pathway." },
      { id: "soil-protection-q2", prompt: "Which next step best protects decision quality?", options: [{ id: "a", label: "Add an input before checking runoff" }, { id: "b", label: "Reduce avoidable bare-soil exposure, inspect water pathways and access, record the condition, and recheck after the next relevant water event" }, { id: "c", label: "Ignore the drainage edge" }, { id: "d", label: "Assume every slope needs the same measure" }], correctOptionId: "b", feedback: "The learner can identify and reduce visible risk while preserving a site-specific review; the course does not provide universal designs or prescriptions." },
      { id: "soil-protection-q3", prompt: "What boundary remains essential?", options: [{ id: "a", label: "Slope management can be prescribed without site evidence" }, { id: "b", label: "Engineering, legal, drainage, or site-design questions beyond the evidence should use authorised technical support" }, { id: "c", label: "Runoff pathways never need review" }, { id: "d", label: "A single observation guarantees the cause" }], correctOptionId: "b", feedback: "Field observation can frame a concern and a recheck; technical, legal, drainage, or design decisions require suitable current local authority." }
    ]
  },
  "nursery-batch-readiness-decision": {
    id: "nursery-batch-readiness-decision",
    moduleId: "nursery-for-vegetable-production",
    title: "Simulation: Hold or release a seedling batch using readiness evidence",
    context: "A vegetable seedling batch has uneven height after several hot days. Most trays have firm plugs and healthy-looking roots, but one section is soft, crowded, and has poorer drainage. The field crew is ready to transplant tomorrow and asks for an immediate release decision for every tray.",
    decisionPrompt: "Use root condition, uniformity, growing environment, batch pattern, and field timing evidence to decide what can be released, held, or referred for further review.",
    evidenceChecklist: ["Root plug condition and plant form", "Uniform versus weak tray comparison", "Drainage, spacing, light, and heat context", "Field timing, batch identity, and follow-up condition"],
    reflectionPrompt: "Which observation would make you change a hold or release decision, and what should remain traceable by batch?",
    questions: [
      { id: "nursery-readiness-q1", prompt: "Why should the whole batch not be released from height alone?", options: [{ id: "a", label: "Height is the only nursery quality measure" }, { id: "b", label: "Root condition, uniformity, drainage, and tray pattern can show that one section needs a different decision" }, { id: "c", label: "Every tray always establishes equally" }, { id: "d", label: "Nursery conditions never affect transplant response" }], correctOptionId: "b", feedback: "Seedling readiness is a combined judgement. Comparing strong and weak trays protects the field from carrying avoidable nursery stress forward." },
      { id: "nursery-readiness-q2", prompt: "Which response is most defensible?", options: [{ id: "a", label: "Release every tray without a record" }, { id: "b", label: "Separate the weak section for review, document root and nursery conditions, and release only evidence-supported batches with a field follow-up check" }, { id: "c", label: "Discard all seedlings without inspection" }, { id: "d", label: "Guarantee recovery after transplanting" }], correctOptionId: "b", feedback: "A hold, recovery, or release decision should be traceable by batch and connected to a practical transplant and follow-up check." },
      { id: "nursery-readiness-q3", prompt: "What information makes the decision reviewable?", options: [{ id: "a", label: "Only the seedling variety" }, { id: "b", label: "Batch identity, root and plant observations, nursery conditions, release or hold decision, and the next field check" }, { id: "c", label: "A claim that all trays are healthy" }, { id: "d", label: "A product recommendation" }], correctOptionId: "b", feedback: "A field-ready nursery record connects the observed batch condition to the decision and the evidence that will be checked after transplanting." }
    ]
  }
};

// shared/appliedScenarios.ts
var appliedScenarios = {
  "cost-overrun-plan-revision": {
    id: "cost-overrun-plan-revision",
    moduleId: "cost-planning-and-decisions",
    title: "Scenario: Revise a plan when projected costs exceed supported returns",
    context: "A learner has mapped a vegetable production plan using measured field dimensions and a projected return range based on current evidence. New comparable quotes show higher stated charges and limited availability for several required items, while the return estimate is still based on an unconfirmed buyer requirement and an optimistic harvestable-output assumption. The updated projected costs now exceed the evidence-backed return range. The grower asks the advisor to keep the original plan and omit the higher quotes from the record.",
    decisionPrompt: "Use a cost-and-uncertainty review to decide what must be documented and revised before the plan can be treated as ready for commitment.",
    evidenceChecklist: ["Production objective, field basis, activity scope, quantity calculation, and units", "Comparable source references, quote dates, stated charges, availability, delivery or collection terms, and validity", "Return basis, output and quality assumptions, current buyer or household evidence, and uncertainty markers", "Revision options, evidence gap, review point, and qualified local technical, market, business, financial, or legal support where appropriate"],
    reflectionPrompt: "Which figure most changed the plan, and how would you explain the revision or pause in a way that protects the grower\u2019s objective and the evidence boundary?",
    questions: [
      { id: "cost-overrun-q1", prompt: "What should the advisor do when updated comparable costs exceed the evidence-backed return range?", options: [{ id: "a", label: "Remove the higher quotes so the original plan remains attractive." }, { id: "b", label: "Treat the original return estimate as guaranteed and continue without a review." }, { id: "c", label: "Keep the updated quote evidence, label the return assumptions and uncertainty, and review revision, phased scope, deferral, or qualified support before commitment." }, { id: "d", label: "Increase the expected output assumption until costs appear covered." }], correctOptionId: "c", feedback: "Correct. The planning conclusion must be updated when comparable evidence changes; removing costs or increasing an unsupported return assumption hides the decision risk." },
      { id: "cost-overrun-q2", prompt: "Which quote record best supports a fair comparison between sources?", options: [{ id: "a", label: "A headline price without the item scope, quantity, or date." }, { id: "b", label: "The source reference, same item or service scope and specification, quantity and unit, stated charges, availability, delivery or collection terms, validity, and evidence gaps." }, { id: "c", label: "The name of the source with no terms or quantity." }, { id: "d", label: "A previously used price from a different production plan." }], correctOptionId: "b", feedback: "Correct. A lower quoted figure cannot be compared fairly unless the scope, unit, quantity, terms, timing, and charges are visible." },
      { id: "cost-overrun-q3", prompt: "What is the most defensible way to close the planning review while the buyer requirement and output assumptions remain unconfirmed?", options: [{ id: "a", label: "Commit to the full plan immediately because the original calculation used measured field dimensions." }, { id: "b", label: "State what the evidence currently supports, assign a current verification source and review point, and revise or defer the commitment if the gap remains material." }, { id: "c", label: "Promise the grower that a later market change will cover the difference." }, { id: "d", label: "Use a supplier quote as proof of the buyer requirement." }], correctOptionId: "b", feedback: "Correct. A transparent decision note identifies the remaining evidence gap and a proportionate revision, verification, or deferment route without guaranteeing an outcome." }
    ]
  },
  "crop-selection-evidence-gap": {
    id: "crop-selection-evidence-gap",
    moduleId: "vegetable-production-planning",
    title: "Scenario: Recognise an evidence gap before crop selection",
    context: "A grower wants to select a vegetable crop for a newly accessed field after hearing that one option has strong local demand. The field has a provisional access route and an apparent water source, but the seasonal water reliability and suitability, drainage pattern after heavy rain, current buyer requirements, crop and variety availability, and labour for harvest and handling have not been confirmed. The grower asks for a definitive crop selection today.",
    decisionPrompt: "Use a farm-context evidence ledger to decide what can be said now and which gap must be checked before treating a crop option as a recommendation.",
    evidenceChecklist: ["Grower objective, intended use or buyer, time frame, labour, skills, and operational capacity", "Site access, field history, soil and drainage observations, exposure, and mapped water context", "Current local crop and variety guidance, availability, and crop-health context", "Current market or household requirements, evidence gaps, source for verification, and review or referral route"],
    reflectionPrompt: "Which unknown could most change the proposed crop decision, and how would you explain the need to pause without dismissing the grower\u2019s objective?",
    questions: [
      { id: "crop-selection-gap-q1", prompt: "What is the most appropriate response to the request for a definitive crop selection?", options: [{ id: "a", label: "Select the crop with reported demand because the field appears to have water." }, { id: "b", label: "State the promising option as a final recommendation without checking the missing context." }, { id: "c", label: "Record the grower objective and the current evidence, then identify the unresolved water, drainage, market, availability, and operational gaps that could change the decision." }, { id: "d", label: "Choose a crop only from a generic list because every field has similar constraints." }], correctOptionId: "c", feedback: "Correct. Demand and an apparent water source are starting information, not enough evidence to claim a crop is a fit for this specific farm context." },
      { id: "crop-selection-gap-q2", prompt: "Which missing evidence has the clearest potential to alter the decision before selection?", options: [{ id: "a", label: "A current check of seasonal water suitability and reliability, field drainage after rain, and the grower\u2019s harvest and handling capacity." }, { id: "b", label: "A preferred colour for a field sign." }, { id: "c", label: "An unverified crop story from a different farm." }, { id: "d", label: "A product list without crop, site, or grower context." }], correctOptionId: "a", feedback: "Correct. Water, drainage, and delivery capacity can materially change whether an option is practical and should be verified through context-appropriate current evidence." },
      { id: "crop-selection-gap-q3", prompt: "How should the advisor close the planning conversation while important gaps remain?", options: [{ id: "a", label: "Commit to planting before the next review so momentum is not lost." }, { id: "b", label: "Document what is known, assign the next evidence source and review point, and use current authorised local guidance or qualified support before a consequential choice." }, { id: "c", label: "Ignore the grower\u2019s objective until every possible fact is known." }, { id: "d", label: "Assume that a nearby field has identical water, market, and labour conditions." }], correctOptionId: "b", feedback: "Correct. The advisor should preserve the grower\u2019s purpose while making the evidence gap, verification source, and decision boundary clear." }
    ]
  },
  "conflicting-soil-and-crop-evidence": {
    id: "conflicting-soil-and-crop-evidence",
    moduleId: "soil-and-nutrition",
    title: "Scenario: Reconcile conflicting soil and crop evidence",
    context: "A vegetable crop has pale, uneven growth in a low area. A recent soil report from that zone suggests low nutrient availability, but the comparison walk finds shallow roots, dense wet soil below the surface, and healthier plants on a nearby better-drained position. The grower requests an immediate nutrient product choice for the whole field.",
    decisionPrompt: "Use matched-zone evidence to decide what must be clarified before any nutrient response is considered.",
    evidenceChecklist: ["Crop stage, field pattern, and matched healthy or typical comparison", "Root distribution, profile structure, pore condition, and moisture observations", "Sampling zone, depth, collection context, and current laboratory interpretation basis", "Recent weather, water movement, management history, uncertainty, and a bounded recheck or referral route"],
    reflectionPrompt: "Which observation most challenged your first explanation, and what evidence would justify revising the next step?",
    questions: [
      { id: "conflict-soil-crop-q1", prompt: "What is the most defensible interpretation of the conflicting evidence?", options: [{ id: "a", label: "The low nutrient result proves an immediate product decision is needed everywhere." }, { id: "b", label: "The shallow roots and wet dense profile may limit uptake or response, so the nutrient report needs root-zone context before a field-wide decision." }, { id: "c", label: "The healthier comparison area is irrelevant because it has different drainage." }, { id: "d", label: "A pale crop always confirms nutrient deficiency." }], correctOptionId: "b", feedback: "Correct. A nutrient value is important evidence, but root-zone condition and matched-zone comparison can change what it means for crop response." },
      { id: "conflict-soil-crop-q2", prompt: "Which additional record would best help another advisor assess the evidence?", options: [{ id: "a", label: "Only the suspected nutrient name." }, { id: "b", label: "A comparison note with crop stage, mapped positions, root and profile observations, moisture context, sample identity, and recent management history." }, { id: "c", label: "A product list without field observations." }, { id: "d", label: "One photograph of the palest leaf without a location." }], correctOptionId: "b", feedback: "Correct. The evidence needs to preserve the contrast between areas and the sampling context, not only the visual symptom or a product idea." },
      { id: "conflict-soil-crop-q3", prompt: "What is the appropriate next step while uncertainty remains?", options: [{ id: "a", label: "Choose a high-rate product for the entire field before the next observation." }, { id: "b", label: "Ignore the soil result because roots are shallow." }, { id: "c", label: "Record the evidence limit, recheck or extend the matched comparison, and seek current authorised interpretation or qualified support if the decision remains consequential." }, { id: "d", label: "Combine every field zone into one average sample and assume the cause is resolved." }], correctOptionId: "c", feedback: "Correct. The immediate task is to reduce the important uncertainty through traceable comparison and appropriate interpretation, not to force an input decision." }
    ]
  },
  "water-root-zone-decision": {
    id: "water-root-zone-decision",
    moduleId: "water-management",
    title: "Scenario: Protect the root zone after uneven irrigation",
    context: "A tomato block on a fine-textured section has received two long irrigations after a hot week. The surface is dry by noon, but a root-zone check at 15 cm finds wet, sticky soil, weak aeration, and yellowing lower leaves in the low area. A short rain event is forecast tomorrow.",
    decisionPrompt: "Choose the evidence-led next step; the goal is to protect both usable water and air around roots.",
    evidenceChecklist: ["Root-zone moisture and structure at the active rooting depth", "Distribution of symptoms and drainage pattern", "Forecast rain and the irrigation-system setting", "Water-source condition if water will contact a food crop"],
    reflectionPrompt: "What observation would make you adjust the next irrigation timing or drainage action?",
    questions: [
      { id: "water-q1", prompt: "Which field observation should carry the most weight before applying more water?", options: [{ id: "a", label: "The dry surface at midday" }, { id: "b", label: "The wet, poorly aerated rooting zone and low-area pattern" }, { id: "c", label: "The calendar date of the last irrigation" }, { id: "d", label: "The total irrigated area" }], correctOptionId: "b", feedback: "Root-zone moisture and aeration, together with the spatial pattern, are stronger decision evidence than surface appearance alone." },
      { id: "water-q2", prompt: "What is the most defensible immediate action?", options: [{ id: "a", label: "Increase duration because the surface dries by noon" }, { id: "b", label: "Continue the schedule unchanged until leaves recover" }, { id: "c", label: "Pause or reduce irrigation in the affected zone, inspect drainage, and reassess after the forecast rain" }, { id: "d", label: "Apply fertiliser to correct the yellowing first" }], correctOptionId: "c", feedback: "The evidence indicates possible excess water and poor air supply. Drainage and a weather-aware reassessment protect roots before another application." },
      { id: "water-q3", prompt: "Which record best supports the next review?", options: [{ id: "a", label: "Only the total minutes irrigated" }, { id: "b", label: "Root-zone condition before and after, rainfall, drainage observation, action, and review trigger" }, { id: "c", label: "A general note that the field looked wet" }, { id: "d", label: "The crop name only" }], correctOptionId: "b", feedback: "A complete record links field evidence to the action and specifies the condition that would change the next decision." }
    ]
  },
  "fertilisation-limiting-factor-decision": {
    id: "fertilisation-limiting-factor-decision",
    moduleId: "vegetable-fertilisation",
    title: "Scenario: Revise a fertilisation plan after uneven crop response",
    context: "A pepper crop has weak growth in one compacted, lower-drainage zone. The grower proposes repeating a high-nitrogen application across the whole field. A soil test and field notes show low aeration in the affected zone, acceptable nutrient supply in the better area, and recent heavy rainfall.",
    decisionPrompt: "Use the 4R approach to address the field\u2019s limiting factor rather than applying a routine input.",
    evidenceChecklist: ["Soil condition, drainage, and root access", "Soil-test or crop evidence by management zone", "Crop stage and expected nutrient demand", "Product analysis, label, rate, timing, and placement constraints"],
    reflectionPrompt: "Which limiting factor would you address first, and what evidence would justify revising the rate or placement?",
    questions: [
      { id: "fert-q1", prompt: "What is the most important conclusion from the contrasting zones?", options: [{ id: "a", label: "All plants need more nitrogen immediately" }, { id: "b", label: "The compacted, poorly drained zone may limit root function before nutrient rate is increased" }, { id: "c", label: "Soil tests are unnecessary when leaves are pale" }, { id: "d", label: "The better zone proves the whole field needs identical management" }], correctOptionId: "b", feedback: "The difference between zones points to a physical root-zone constraint. A nutrient rate cannot reliably overcome poor aeration and root access." },
      { id: "fert-q2", prompt: "Which 4R response is most defensible?", options: [{ id: "a", label: "Use the same high rate everywhere because it is fast" }, { id: "b", label: "Choose a source without checking the analysis or label" }, { id: "c", label: "Correct the limiting root-zone condition, then match a verified source, rate, time, and placement to the zone and crop stage" }, { id: "d", label: "Place fertiliser directly against roots to ensure uptake" }], correctOptionId: "c", feedback: "The 4Rs require the input decision to fit evidence about soil, crop demand, source analysis, timing, and safe placement." },
      { id: "fert-q3", prompt: "What should the follow-up record include?", options: [{ id: "a", label: "Only the product brand" }, { id: "b", label: "The limiting-factor evidence, source analysis, actual amount, placement, soil condition, crop response, and revision trigger" }, { id: "c", label: "A note that fertiliser was applied" }, { id: "d", label: "Only a yield estimate" }], correctOptionId: "b", feedback: "A usable fertilisation record makes the 4R decision and its field response traceable for later revision." }
    ]
  },
  "ipm-scout-to-action-decision": {
    id: "ipm-scout-to-action-decision",
    moduleId: "integrated-pest-management",
    title: "Scenario: Decide an IPM response before escalation",
    context: "A cucumber field shows patchy leaf feeding and a small number of insects in one edge row. The affected zone also has volunteer weeds and crop residue. Scouting identifies natural enemies on several plants, and the grower asks for an immediate broad-spectrum spray before confirming the target or incidence.",
    decisionPrompt: "Select an observation-to-decision response that protects the crop and beneficial organisms.",
    evidenceChecklist: ["Verified pest or injury evidence and affected plant part", "Incidence, severity, field pattern, and crop stage", "Beneficial organisms and pest-conducive conditions", "Prevention, cultural, physical, biological, and only then lawful product options"],
    reflectionPrompt: "What evidence would show that escalation is justified, and how would you protect beneficial organisms?",
    questions: [
      { id: "ipm-q1", prompt: "What should happen before selecting a crop-protection product?", options: [{ id: "a", label: "Confirm the target, map incidence and severity, inspect beneficials, and identify conducive conditions" }, { id: "b", label: "Choose the strongest available product" }, { id: "c", label: "Spray every plant so the pattern does not matter" }, { id: "d", label: "Ignore edge-row evidence because it is not central" }], correctOptionId: "a", feedback: "IPM starts with verified observation and analysis. Pattern, severity, beneficials, and conditions determine whether intervention is justified." },
      { id: "ipm-q2", prompt: "Which first response best fits the evidence?", options: [{ id: "a", label: "A broad-spectrum product without further checks" }, { id: "b", label: "Remove volunteer weeds and residue, continue targeted scouting, and use an appropriate non-product or biological measure if evidence supports it" }, { id: "c", label: "Stop all observation until visible injury increases" }, { id: "d", label: "Treat beneficial organisms as pests" }], correctOptionId: "b", feedback: "Sanitation and targeted monitoring address likely pest-conducive conditions while preserving beneficial organisms and decision options." },
      { id: "ipm-q3", prompt: "If a product is later justified, which condition remains essential?", options: [{ id: "a", label: "Use any product that is available" }, { id: "b", label: "Use a lawful, crop- and target-specific, label-directed option with applicable safety and interval requirements" }, { id: "c", label: "Apply before identifying the target" }, { id: "d", label: "Skip the follow-up check" }], correctOptionId: "b", feedback: "Chemical action is a constrained last resort within IPM. Legal fit, target specificity, label direction, safety, and review remain essential." }
    ]
  },
  "drip-uniformity-and-water-quality-decision": {
    id: "drip-uniformity-and-water-quality-decision",
    moduleId: "drip-irrigation-system",
    title: "Scenario: Restore uniform drip delivery before changing the schedule",
    context: "Near-tank plants are saturated while far-row plants are dry. The source water contains visible sediment, the filter-cleaning record is missing, and one lateral has a leak. The grower proposes extending every irrigation run immediately.",
    decisionPrompt: "Trace the full water path before changing duration, pressure, or replacing parts.",
    evidenceChecklist: ["Source-water condition and filtration state", "Pressure, zones, and far-end flow", "Emitter output and soil wetting pattern", "Leaks, clogs, flushing history, and maintenance record"],
    reflectionPrompt: "Which observation would show that uniformity has improved without overwatering the near-tank zone?",
    questions: [
      { id: "drip-q1", prompt: "What evidence best explains why a longer run across the whole block may worsen the problem?", options: [{ id: "a", label: "Near and far rows always need identical water" }, { id: "b", label: "The contrasting wetting pattern may result from filtration, pressure, clogging, or leaks along the water path" }, { id: "c", label: "Sediment affects only crop colour" }, { id: "d", label: "Run time is the only part of a drip system that matters" }], correctOptionId: "b", feedback: "Uneven wetting requires a water-path diagnosis. Increasing run time can saturate already wet areas while leaving delivery faults unresolved." },
      { id: "drip-q2", prompt: "Which immediate response is most defensible?", options: [{ id: "a", label: "Extend the run for every zone before inspecting equipment" }, { id: "b", label: "Inspect and maintain filtration, check pressure and far-end flow, locate leaks or clogs, then flush and reassess wetting" }, { id: "c", label: "Replace all emitters without checking the source or filter" }, { id: "d", label: "Ignore far-row plants until the next irrigation cycle" }], correctOptionId: "b", feedback: "The evidence calls for systematic inspection from source through filter, pressure, laterals, emitters, and field wetting before a schedule adjustment." },
      { id: "drip-q3", prompt: "What record best supports the next maintenance decision?", options: [{ id: "a", label: "Only the total irrigation time" }, { id: "b", label: "Filter state, pressure, far-end flow, leak or clog findings, flushing action, wetting check, and next inspection date" }, { id: "c", label: "A note that the system was repaired" }, { id: "d", label: "The crop variety only" }], correctOptionId: "b", feedback: "A traceable maintenance record connects a delivery observation to corrective action and confirms whether field uniformity changed." }
    ]
  },
  "harvest-quality-and-food-safety-decision": {
    id: "harvest-quality-and-food-safety-decision",
    moduleId: "harvesting-and-post-harvest-handling",
    title: "Scenario: Protect market quality and food safety at harvest",
    context: "A team is harvesting mixed-maturity vegetables into rough containers at midday. Filled containers are waiting in direct sun, washing water has not been checked, and a recent crop-protection application has no verified interval record.",
    decisionPrompt: "Protect quality and food safety at every hand-off rather than relying on downstream sorting.",
    evidenceChecklist: ["Crop-specific maturity and market criteria", "Harvest time, handling tools, and container condition", "Shade, cleaning, cooling, sorting, and defect control", "Water safety, hygiene, and any applicable pre-harvest interval record"],
    reflectionPrompt: "Which hand-off is most likely to cause preventable loss, and what observation will verify the correction?",
    questions: [
      { id: "harvest-q1", prompt: "What should determine whether a crop is harvested now?", options: [{ id: "a", label: "Container availability alone" }, { id: "b", label: "Crop-specific maturity and market-readiness evidence, with a suitable harvest-time plan" }, { id: "c", label: "Whether the team has spare labour" }, { id: "d", label: "The expectation that grading will remove poor produce" }], correctOptionId: "b", feedback: "Harvest timing begins with crop maturity and market readiness. Later sorting cannot restore quality lost by premature, overmature, or heat-damaged harvest." },
      { id: "harvest-q2", prompt: "Which first handling adjustment best protects produce quality?", options: [{ id: "a", label: "Leave full containers in sun until washing begins" }, { id: "b", label: "Use clean, low-injury containers and move harvested produce promptly into shade with a crop-suitable handling sequence" }, { id: "c", label: "Wash all produce in unverified water to cool it quickly" }, { id: "d", label: "Mix damaged and sound produce to save time" }], correctOptionId: "b", feedback: "Gentle containers and prompt shade reduce mechanical and heat injury. Water and cleaning must be suitable for the crop and food-safety context." },
      { id: "harvest-q3", prompt: "What must be resolved before the crop enters the market chain?", options: [{ id: "a", label: "The team\u2019s preferred sorting order" }, { id: "b", label: "Verified applicable interval, hygiene and water controls, alongside the maturity and defect record" }, { id: "c", label: "Only the expected sale price" }, { id: "d", label: "A plan to remove all labels from containers" }], correctOptionId: "b", feedback: "Food-safety controls and applicable crop-protection intervals are decision conditions, not optional paperwork after harvest." }
    ]
  },
  "qualified-field-diagnosis-decision": {
    id: "qualified-field-diagnosis-decision",
    moduleId: "field-diagnosis-in-vegetable-crops",
    title: "Scenario: Make a qualified diagnosis before recommending intervention",
    context: "A vegetable crop has patchy yellowing and stunting after both a new irrigation pattern and a recent input change. Symptoms appear in a low area, but some affected plants also have weak roots. The grower requests a certain diagnosis and immediate product recommendation.",
    decisionPrompt: "Separate observation from assumption, compare plausible causes, and set a safe verification step.",
    evidenceChecklist: ["Affected and healthy comparison plants", "Symptoms, signs, roots, incidence, severity, and field pattern", "Irrigation, weather, soil, and recent input history", "Uncertainty, safe next observation, and escalation trigger"],
    reflectionPrompt: "What finding would shift your leading explanation, and when would you escalate for specialist support?",
    questions: [
      { id: "diagnosis-q1", prompt: "What is the strongest first diagnostic approach?", options: [{ id: "a", label: "Name a single disease from yellow leaves alone" }, { id: "b", label: "Compare affected and healthy areas, inspect roots and plant parts, map the pattern, and review water and input history" }, { id: "c", label: "Apply a broad product before taking notes" }, { id: "d", label: "Ignore the low-area pattern because symptoms are visible elsewhere" }], correctOptionId: "b", feedback: "A qualified diagnosis uses multiple observations and competing explanations. Yellowing and stunting alone do not prove one cause." },
      { id: "diagnosis-q2", prompt: "Which recommendation best handles the evidence currently available?", options: [{ id: "a", label: "Guarantee a disease diagnosis and recommend an input" }, { id: "b", label: "State the uncertainty, correct or test the most plausible field constraint safely, and set a specific follow-up observation" }, { id: "c", label: "Treat all plants the same without comparing zones" }, { id: "d", label: "Wait without recording any further evidence" }], correctOptionId: "b", feedback: "The advisor should name the evidence limit, take a low-risk verification step, and specify what would trigger revision or escalation." },
      { id: "diagnosis-q3", prompt: "Which record makes later diagnosis more defensible?", options: [{ id: "a", label: "A single label such as 'disease'" }, { id: "b", label: "Mapped pattern, healthy comparison, root and plant observations, recent practices, action, uncertainty, and follow-up trigger" }, { id: "c", label: "Only a photograph without field history" }, { id: "d", label: "Only the crop name" }], correctOptionId: "b", feedback: "A transparent field record preserves the observations, alternative explanations, and review condition behind an advisory recommendation." }
    ]
  },
  "disease-cycle-and-escalation-decision": {
    id: "disease-cycle-and-escalation-decision",
    moduleId: "disease-identification-and-management",
    title: "Scenario: Break a disease-conducive cycle before product escalation",
    context: "Wet weather coincides with spreading wilt and leaf spots. The field has overhead wetting, crop debris, and a recent planting from an uncertain material source. The grower wants an immediate product choice before signs, roots, field pattern, and look-alikes are examined.",
    decisionPrompt: "Verify the likely cause and interrupt spread pathways before any lawful, label-directed product decision.",
    evidenceChecklist: ["Symptoms, signs, affected plant part, roots, and field pattern", "Wetness, water movement, crop history, planting material, and sanitation", "Biotic and abiotic look-alikes, incidence, severity, and spread pathway", "Prevention, drainage, sanitation, resistant material, vector management, and constrained escalation"],
    reflectionPrompt: "Which spread pathway can be interrupted immediately, and which evidence would justify escalation?",
    questions: [
      { id: "disease-q1", prompt: "What should happen before selecting a disease-management product?", options: [{ id: "a", label: "Verify symptoms and signs, inspect roots and pattern, assess wetness and history, and rule out relevant look-alikes" }, { id: "b", label: "Assume all wilt after rain has the same cause" }, { id: "c", label: "Choose a product based on leaf colour only" }, { id: "d", label: "Ignore the source of planting material" }], correctOptionId: "a", feedback: "Disease management begins with qualified diagnosis. Plant part, signs, roots, pattern, wetness, and history help distinguish disease from abiotic constraints." },
      { id: "disease-q2", prompt: "Which first response best interrupts a likely disease-conducive cycle?", options: [{ id: "a", label: "Maintain wet foliage and leave debris in place" }, { id: "b", label: "Improve sanitation and water management, reduce spread conditions, and continue targeted monitoring" }, { id: "c", label: "Delay all field observations until the crop fails" }, { id: "d", label: "Mix uncertain inputs without checking compatibility" }], correctOptionId: "b", feedback: "Prevention-led IPM addresses sanitation, water movement, material risk, and spread pathways while further evidence is collected." },
      { id: "disease-q3", prompt: "If escalation becomes justified, what remains essential?", options: [{ id: "a", label: "Use any available product immediately" }, { id: "b", label: "Use a lawful, crop- and target-appropriate, label-directed option with safety, interval, and review requirements" }, { id: "c", label: "Stop monitoring once a product is selected" }, { id: "d", label: "Treat diagnosis as unnecessary" }], correctOptionId: "b", feedback: "A product does not replace diagnosis or prevention. Legal fit, target specificity, label direction, safety, intervals, and outcome review remain required." }
    ]
  },
  "pesticide-stewardship-stop-decision": {
    id: "pesticide-stewardship-stop-decision",
    moduleId: "responsible-use-of-pesticides",
    title: "Scenario: Stop an unsafe spray decision",
    context: "A grower plans to use an unlabeled leftover product in heat and wind with a leaking, uncalibrated sprayer near a water source. The target has not been verified, personal protective equipment is incomplete, and no application or interval record is available.",
    decisionPrompt: "Stop the unsafe action and use the label, legal fit, people, water, equipment, weather, and record requirements as a complete decision check.",
    evidenceChecklist: ["Verified target and non-product alternatives", "Original label, registration, crop-target fit, active ingredient, and applicable interval", "PPE, hygiene, measuring, mixing, and water-source protection", "Sprayer condition, nozzle choice, calibration, weather, coverage, and application record"],
    reflectionPrompt: "Which condition would allow the decision to move from 'stop' to a lawful, carefully controlled action?",
    questions: [
      { id: "pesticide-q1", prompt: "What is the correct immediate decision?", options: [{ id: "a", label: "Proceed quickly before wind increases" }, { id: "b", label: "Stop: the target, label and legal fit, weather, PPE, water protection, and equipment conditions do not yet support application" }, { id: "c", label: "Use the leftover product at a lower rate" }, { id: "d", label: "Spray only near the water source" }], correctOptionId: "b", feedback: "An unlabeled product, unverified target, unsafe weather, incomplete PPE, water risk, and faulty equipment are separate reasons not to proceed." },
      { id: "pesticide-q2", prompt: "Which check must be completed before a product is even considered?", options: [{ id: "a", label: "Confirm the target and lawful crop-target product fit from the original label and applicable requirements" }, { id: "b", label: "Choose the strongest smell or colour" }, { id: "c", label: "Assume leftovers remain suitable" }, { id: "d", label: "Ignore interval information if harvest is near" }], correctOptionId: "a", feedback: "Responsible use starts with verified need and lawful, label-directed fit. An unlabeled or unsuitable leftover product is not a defensible option." },
      { id: "pesticide-q3", prompt: "What equipment and conditions must be addressed before a lawful application?", options: [{ id: "a", label: "Only the tank volume" }, { id: "b", label: "Leak repair, suitable nozzle and calibration, weather fit, PPE and hygiene, water protection, and a complete application record" }, { id: "c", label: "Faster walking speed" }, { id: "d", label: "A higher pressure without calibration" }], correctOptionId: "b", feedback: "Safe, effective stewardship connects maintained calibrated equipment with weather, people, water, label direction, and traceable records." }
    ]
  },
  "weed-persistence-and-control-decision": {
    id: "weed-persistence-and-control-decision",
    moduleId: "weed-management",
    title: "Scenario: Break a weed competition and persistence cycle",
    context: "A direct-seeded tomato field has early weed patches, flowering purslane, triangular-stem weeds, and persistent nutsedge. The grower wants one late, blanket response without mapping density, crop stage, weed type, weather, or the persistence mechanism.",
    decisionPrompt: "Control the critical interference risk and persistence mechanism rather than only visible top growth.",
    evidenceChecklist: ["1 m\xB2 sample, field map, density, crop stage, and interference risk", "Weed morphology, flowering, seed, tuber, rhizome, or other persistence evidence", "Alternative-host, residue, mulch, tillage, hand-removal, and sanitation options", "Any justified product\u2019s lawful label, weather, drift, nozzle, pressure, and equipment safeguards"],
    reflectionPrompt: "Which persistence mechanism should guide the first control sequence, and what would show the strategy is working?",
    questions: [
      { id: "weed-q1", prompt: "What should guide the first weed-management decision?", options: [{ id: "a", label: "A blanket action without identifying weeds" }, { id: "b", label: "A mapped sample of density and crop stage, with morphology and seed or underground persistence evidence" }, { id: "c", label: "The assumption that all weeds persist in the same way" }, { id: "d", label: "Only the crop variety" }], correctOptionId: "b", feedback: "Density, crop-stage interference, weed identity, and persistence mechanism determine the timing and combination of controls." },
      { id: "weed-q2", prompt: "Which response best fits flowering weeds and persistent nutsedge risk?", options: [{ id: "a", label: "Delay action until every weed is mature" }, { id: "b", label: "Use timely, targeted physical and cultural actions that prevent seed set and address underground persistence, then review the field pattern" }, { id: "c", label: "Remove visible leaves only and ignore tubers" }, { id: "d", label: "Treat all control methods as identical" }], correctOptionId: "b", feedback: "Weed control should prevent seed production and address persistence mechanisms such as tubers, while fitting crop stage and field conditions." },
      { id: "weed-q3", prompt: "If a herbicide decision is justified, what condition remains essential?", options: [{ id: "a", label: "Use it without checking weather or equipment" }, { id: "b", label: "Use only a lawful, label-directed option with crop and target fit, drift and weather safeguards, suitable nozzle and pressure, and maintained equipment" }, { id: "c", label: "Apply over flowering weeds because speed is all that matters" }, { id: "d", label: "Skip the follow-up weed sample" }], correctOptionId: "b", feedback: "Any herbicide action is constrained by label, target and crop fit, weather, drift, nozzle, pressure, equipment, and outcome review." }
    ]
  },
  ...extendedFieldSimulations
};
var appliedScenarioByModuleId = Object.values(appliedScenarios).reduce(
  (scenarios, scenario) => ({ ...scenarios, [scenario.moduleId]: scenario }),
  {}
);
function scoreAppliedScenario(scenario, answers) {
  const results = scenario.questions.map((question) => ({
    questionId: question.id,
    correct: answers[question.id] === question.correctOptionId,
    feedback: question.feedback
  }));
  const correctCount = results.filter((result) => result.correct).length;
  const score = Math.round(correctCount / scenario.questions.length * 100);
  return { score, correctCount, totalQuestions: scenario.questions.length, passed: score >= 67, results };
}

// shared/cropDiagnosisAnnotation.ts
var annotationLabelOptions = [
  { id: "field-pattern", label: "Field pattern", description: "Distribution, patch edge, or affected zone" },
  { id: "affected-unaffected", label: "Affected / unaffected comparison", description: "A useful comparison point" },
  { id: "symptom-sign", label: "Symptom / sign", description: "Visible plant response or possible sign" },
  { id: "pest-beneficial", label: "Pest / beneficial evidence", description: "Injury, pest stage, trap, or beneficial organism" },
  { id: "contributing-condition", label: "Contributing condition", description: "Soil, water, crop stage, weather, sanitation, or history clue" },
  { id: "uncertainty", label: "Uncertainty", description: "Evidence that needs another field check" }
];
var cropDiagnosisAnnotationCases = [
  {
    id: "pattern-and-water-context",
    moduleIds: ["field-diagnosis-in-vegetable-crops", "water-management", "integrated-pest-management"],
    title: "Case 1 \xB7 Pattern before cause",
    focus: "An uneven patch sits beside plants that appear less affected. Annotate the distribution and any water or soil context you can see.",
    imageSrc: "/manus-storage/diagnosis-case-field-pattern_7250bab6.jpg",
    alt: "Simulated training photo of an uneven patch of pale and wilted tomato plants beside healthier plants with visible soil and drip-line context.",
    visualWarning: "This simulated image contains field clues only. It does not establish why plants are affected.",
    requiredLabels: ["field-pattern", "affected-unaffected", "contributing-condition", "uncertainty"],
    prompt: "Which next step best protects against mistaking a visible patch for a confirmed cause?",
    options: [
      { id: "a", label: "Describe the affected and unaffected zones, inspect root-zone and irrigation evidence, record field history, and retain uncertainty before selecting an action." },
      { id: "b", label: "Treat every pale plant as one confirmed disease because the patch is visible in the image." },
      { id: "c", label: "Ignore the healthier plants because the affected patch is the only evidence that matters." }
    ],
    correctOptionId: "a",
    feedback: "A pattern can direct investigation, but it does not confirm a disease, water problem, nutrient issue, or other cause. Compare zones and collect related field evidence.",
    safeNextStep: "Recheck a defined affected and unaffected sample with root-zone, irrigation, crop-history, and plant-condition evidence; seek qualified support when the cause or risk remains uncertain."
  },
  {
    id: "leaf-symptoms-and-uncertainty",
    moduleIds: ["field-diagnosis-in-vegetable-crops", "disease-identification-and-management", "vegetable-fertilisation"],
    title: "Case 2 \xB7 Describe before diagnosing",
    focus: "Annotate visible yellowing, lesions, leaf position, healthier comparison foliage, and any evidence that the image cannot provide.",
    imageSrc: "/manus-storage/diagnosis-case-leaf-symptoms_f1abd158.jpg",
    alt: "Simulated training photo of tomato foliage showing yellowing and small brown lesions alongside healthier green leaves.",
    visualWarning: "Leaf symptoms have multiple possible explanations. The image is not a confirmed diagnosis or nutrient recommendation.",
    requiredLabels: ["symptom-sign", "affected-unaffected", "uncertainty"],
    prompt: "What is the most defensible annotation-based conclusion from the photograph alone?",
    options: [
      { id: "a", label: "Leaves show visible yellowing and lesions; plant part, pattern, signs, roots, water, history, and distribution still need field checking before a cause is named." },
      { id: "b", label: "The exact pathogen is confirmed because a brown lesion can be seen." },
      { id: "c", label: "A fertiliser product and application rate can be selected from leaf colour alone." }
    ],
    correctOptionId: "a",
    feedback: "Good diagnosis begins with accurate symptom description and comparison, then tests competing explanations with field and plant evidence. A photograph alone is insufficient for a confirmed cause or prescription.",
    safeNextStep: "Record the symptom distribution and plant part, compare affected/unaffected plants, inspect for signs and root context where appropriate, then use current qualified diagnostic support when uncertainty persists."
  },
  {
    id: "injury-pests-and-beneficials",
    moduleIds: ["insect-pests-and-mites-identification-and-management", "integrated-pest-management", "field-diagnosis-in-vegetable-crops"],
    title: "Case 3 \xB7 Separate injury, pests, and beneficials",
    focus: "Annotate injury, any observed pest evidence, beneficial-organism evidence, the sampled plant part, and what would need counting or rechecking.",
    imageSrc: "/manus-storage/diagnosis-case-pest-beneficial_dd9bfecb.jpg",
    alt: "Simulated training photo of a leafy vegetable with modest chewing injury, small insects under a leaf, and a visible beneficial predatory insect.",
    visualWarning: "Visible injury and insects are evidence to record, not automatic authority for a control action.",
    requiredLabels: ["pest-beneficial", "symptom-sign", "uncertainty"],
    prompt: "Which record would best support an IPM decision after this visual observation?",
    options: [
      { id: "a", label: "Record plant part, injury pattern, sampled and affected units, pest stage/count, beneficial observations, crop stage, field pattern, and a repeatable recheck route." },
      { id: "b", label: "Record only that insects are visible, then choose a product without counting or checking beneficials." },
      { id: "c", label: "Treat chewing injury and every insect as the same evidence category." }
    ],
    correctOptionId: "a",
    feedback: "IPM evidence keeps injury, pest stage/count, beneficial organisms, crop context, and field distribution distinct. A visible insect is not a whole-field density estimate or a treatment decision.",
    safeNextStep: "Use a repeatable scouting unit and route, retain pest and beneficial observations separately, verify any current threshold and legal/product fit, and seek authorised crop-protection support for uncertain or high-consequence decisions."
  }
];
var cropDiagnosisAnnotationByModuleId = Object.fromEntries(
  cropDiagnosisAnnotationCases.flatMap((caseItem) => caseItem.moduleIds.map((moduleId) => [moduleId, caseItem]))
);
var annotationSupervisorReviewRequirements = {
  supervisorRole: "admin",
  minimumRationaleLength: 80,
  minimumFeedbackLength: 20,
  statuses: ["submitted", "reviewed", "revision_requested"],
  formalGateBoundary: "Supervisor review is private developmental feedback and does not alter lesson progression, formal assessment scores, certificate issuance, or owner-alert rules."
};

// shared/competencyFramework.ts
var competencyDomains = [
  { id: "advisory-judgement", title: "Advisory judgement and professional practice", purpose: "Frame crop decisions, distinguish evidence from inference, communicate clearly, and set review or referral boundaries.", fieldStatement: "I can turn a grower question into a transparent, reviewable field decision without claiming more certainty than the evidence supports." },
  { id: "site-soil-crop-analysis", title: "Site, soil, and crop-performance analysis", purpose: "Read crop, soil, climate, terrain, and root-zone conditions as connected production constraints.", fieldStatement: "I can compare field zones and identify the evidence needed to test the leading crop-performance limitation." },
  { id: "farm-planning-economics", title: "Farm planning, crop fit, and economics", purpose: "Match production choices to context, resources, market, and risk rather than applying generic plans.", fieldStatement: "I can explain a crop-production choice with its practical, economic, and uncertainty conditions." },
  { id: "soil-nutrient-stewardship", title: "Soil and nutrient stewardship", purpose: "Collect representative evidence, protect soil function, and make cautious nutrient-management decisions.", fieldStatement: "I can plan, record, and review soil and nutrient actions using field and laboratory evidence with stated assumptions." },
  { id: "nursery-establishment", title: "Nursery quality and crop establishment", purpose: "Protect seedling quality, transplant acceptance, and early stand performance.", fieldStatement: "I can inspect, accept or hold, establish, and review seedlings using traceable quality evidence." },
  { id: "water-irrigation", title: "Water and irrigation performance", purpose: "Assess water-air balance, delivery performance, and irrigation decisions across crop stage and field variation.", fieldStatement: "I can measure, compare, and review water or irrigation evidence before proposing a practical next step." },
  { id: "crop-care-quality", title: "Crop care, harvest, and market quality", purpose: "Protect crop structure, market quality, hygiene, handling, and traceability through the production cycle.", fieldStatement: "I can prioritise an operational crop-care or harvest-quality risk and specify evidence for its review." },
  { id: "crop-health-stewardship", title: "Crop health, IPM, and pesticide stewardship", purpose: "Use quantified observation, competing explanations, prevention, and lawful escalation boundaries for crop-health decisions.", fieldStatement: "I can separate symptoms, pests, beneficials, patterns, and uncertainty before selecting a low-risk IPM or referral next step." }
];
var competencyPerformanceLevels = [
  { id: "prepare", label: "Prepare", description: "Frames the task, selects a suitable method, and names the evidence and safety conditions required before acting." },
  { id: "perform", label: "Perform", description: "Completes the observable field task or decision sequence using traceable evidence rather than unsupported assumptions." },
  { id: "review-refer", label: "Review and refer", description: "Sets a follow-up indicator, interprets uncertainty, and revises, stops, or refers when the evidence or risk requires it." }
];
var moduleCompetencies = [
  { moduleId: "advisory-practice", domainId: "advisory-judgement", title: "Frame a defensible advisory decision", competencyStatement: "Convert a grower question into an evidence-led, reviewable advisory decision.", performanceTask: "Create a field-visit decision note that separates observations, reports, assumptions, recommendation conditions, and follow-up.", evidence: "Field question, affected/unaffected comparison, decision rationale, constraint, recheck trigger, and referral boundary.", criteria: ["States the decision before proposing an action.", "Separates observation, report, inference, and uncertainty.", "Names a practical follow-up or referral condition."], remediationFocus: "Rebuild the note from observation to decision before revisiting the module check.", safetyBoundary: "Defer or refer high-consequence decisions when evidence, authority, or competence is insufficient." },
  { moduleId: "soil-and-nutrition", domainId: "site-soil-crop-analysis", title: "Interpret soil context before nutrient action", competencyStatement: "Use rooting, water, structure, and representative sampling context to test a nutrient-management question.", performanceTask: "Plan a zone-based soil and crop observation with a justified sampling approach.", evidence: "Zone sketch, rooting or water observations, sample plan, laboratory-context assumptions, and review point.", criteria: ["Compares materially different zones.", "Explains why root-zone evidence changes interpretation.", "States sampling limits and next checks."], remediationFocus: "Practise distinguishing nutrient symptoms from root-zone and water constraints.", safetyBoundary: "Do not convert a field symptom or report into a nutrient prescription without current local interpretation and supporting evidence." },
  { moduleId: "crop-observation", domainId: "site-soil-crop-analysis", title: "Conduct structured crop observation", competencyStatement: "Observe crop condition systematically and record patterns that can support later diagnosis or management review.", performanceTask: "Use a repeatable observation route to compare plant condition, distribution, stage, and likely contributing context.", evidence: "Observation route, field pattern, comparison plants, growth-stage note, image or sketch where authorised, and uncertainty record.", criteria: ["Uses more than one field position.", "Records distribution and comparison evidence.", "Avoids naming a cause beyond the observation."], remediationFocus: "Repeat the route using the observation-versus-interpretation distinction.", safetyBoundary: "A visual observation is not a confirmed diagnosis or treatment authority." },
  { moduleId: "vegetable-production-planning", domainId: "farm-planning-economics", title: "Build a context-fit vegetable production plan", competencyStatement: "Translate crop, site, season, resource, and market context into a feasible production sequence.", performanceTask: "Prepare a simple production calendar with key decisions, evidence checks, labour or input assumptions, and review dates.", evidence: "Crop-stage calendar, resource assumptions, market or household purpose, risk points, and review schedule.", criteria: ["Links actions to crop stage and context.", "Makes resource assumptions visible.", "Includes a revision point for changing conditions."], remediationFocus: "Rework the calendar around one clear crop stage and one limiting resource.", safetyBoundary: "Do not present local prices, varieties, or timing as universal recommendations; verify current local information." },
  { moduleId: "cost-planning-and-decisions", domainId: "farm-planning-economics", title: "Compare farm decisions with uncertainty", competencyStatement: "Use transparent cost, labour, benefit, and downside assumptions to support a crop decision.", performanceTask: "Compare a proposed action with a lower-risk alternative and explain the assumption most likely to change the decision.", evidence: "Cost or labour estimate, expected benefit, downside risk, alternative action, and follow-up measure.", criteria: ["Distinguishes fact from assumption.", "Includes labour and downside risk.", "Names the evidence that would revise the choice."], remediationFocus: "Practise a two-option comparison before selecting an input or activity.", safetyBoundary: "Do not provide fixed prices, profitability promises, or financial advice without dated local evidence." },
  { moduleId: "crop-and-variety-selection", domainId: "farm-planning-economics", title: "Match crop and variety choice to context", competencyStatement: "Explain a crop or variety choice using production conditions, market purpose, resilience needs, and uncertainty.", performanceTask: "Create a crop-fit comparison for a stated site and market context.", evidence: "Site and season factors, crop purpose, variety criteria, constraints, current local source, and review point.", criteria: ["Uses stated selection criteria.", "Connects choice to context rather than preference.", "Identifies a local fact that needs verification."], remediationFocus: "Revisit crop-fit criteria and distinguish them from product or variety promotion.", safetyBoundary: "Verify current seed availability, approved varieties, and local recommendations through authorised sources." },
  { moduleId: "factors-affecting-crop-yield", domainId: "site-soil-crop-analysis", title: "Prioritise crop-yield constraints", competencyStatement: "Identify linked yield constraints and select the evidence needed to test the most limiting factor.", performanceTask: "Produce a yield-constraint map that ranks possible soil, water, crop, climate, and management limitations.", evidence: "Constraint map, comparison evidence, priority rationale, uncertainty note, and recheck plan.", criteria: ["Considers interacting constraints.", "Prioritises rather than lists every factor.", "Sets evidence to confirm or revise the priority."], remediationFocus: "Practise ranking a field issue instead of treating every symptom as equally important.", safetyBoundary: "Avoid claiming a single cause of low yield without field evidence and appropriate measurement." },
  { moduleId: "climatic-factors-affecting-crop-yield", domainId: "site-soil-crop-analysis", title: "Use climate evidence in crop decisions", competencyStatement: "Relate crop stage and local weather exposure to practical risk-reduction and review actions.", performanceTask: "Prepare a crop-stage climate-risk note using a dated forecast or recorded weather source.", evidence: "Crop stage, weather source/date, exposure, feasible response, uncertainty, and review trigger.", criteria: ["Uses dated weather evidence.", "Relates exposure to crop stage.", "States a condition requiring plan revision."], remediationFocus: "Practise interpreting climate risk as a decision condition rather than a fixed calendar rule.", safetyBoundary: "Do not represent a forecast as certain or prescribe unverified local weather responses." },
  { moduleId: "topographic-factors-affecting-crop-yield", domainId: "site-soil-crop-analysis", title: "Read terrain-linked production risk", competencyStatement: "Use slope, elevation, runoff, drainage, and field position evidence to explain production variation.", performanceTask: "Annotate a field sketch showing terrain-linked zones and their scouting or management implications.", evidence: "Field sketch, slope or runoff observations, zone comparisons, risk statement, and follow-up check.", criteria: ["Connects landform to observable water or soil effects.", "Separates zones before drawing conclusions.", "States a practical measurement or observation to review."], remediationFocus: "Revisit the zone sketch and compare high-risk and lower-risk positions.", safetyBoundary: "Do not make engineering or drainage prescriptions without suitable site assessment and authorised expertise." },
  { moduleId: "edaphic-soil-factors-affecting-crop-yield", domainId: "site-soil-crop-analysis", title: "Assess edaphic constraints", competencyStatement: "Interpret physical, chemical, and biological soil evidence as linked influences on crop yield.", performanceTask: "Complete a soil-function observation note that identifies a dominant constraint and evidence gap.", evidence: "Soil description, root or moisture observation, test context, dominant constraint rationale, and review plan.", criteria: ["Includes physical and biological context.", "Avoids treating a test result in isolation.", "Identifies an evidence limit."], remediationFocus: "Practise combining soil observation with laboratory or crop evidence.", safetyBoundary: "Do not infer soil amendment needs from a single symptom or generic threshold." },
  { moduleId: "soil-degradation-and-management", domainId: "soil-nutrient-stewardship", title: "Plan soil-protection action", competencyStatement: "Identify soil-degradation risks and frame a protective action with measurable review indicators.", performanceTask: "Create a soil-protection plan for a documented erosion, compaction, cover, or organic-matter risk.", evidence: "Risk observation, affected area, causal conditions, feasible protective action, measurement, and follow-up date.", criteria: ["Links action to observed degradation risk.", "Includes a feasible field measure.", "Accounts for timing and operational constraints."], remediationFocus: "Rebuild the plan around one observable risk and one measurable outcome.", safetyBoundary: "Do not prescribe site-specific earthworks or structural interventions without competent local assessment." },
  { moduleId: "nutrients-required-in-plant-nutrition", domainId: "soil-nutrient-stewardship", title: "Interpret nutrient roles cautiously", competencyStatement: "Connect nutrient function, uptake conditions, and crop symptoms without over-diagnosing deficiency.", performanceTask: "Explain competing nutrient and non-nutrient explanations for a crop observation and select the next evidence step.", evidence: "Symptom description, crop part and pattern, root or water context, competing explanations, and next test.", criteria: ["Separates nutrient function from confirmed deficiency.", "Includes uptake conditions.", "Selects a defensible next evidence step."], remediationFocus: "Practise symptom description and competing explanations before naming nutrients.", safetyBoundary: "Leaf colour or a photograph alone is not authority for a nutrient product or rate." },
  { moduleId: "nutrient-management", domainId: "soil-nutrient-stewardship", title: "Build an integrated nutrient-management plan", competencyStatement: "Build a nutrient-management decision that integrates crop demand, soil evidence, source, timing, and review.", performanceTask: "Draft an integrated nutrient plan with stated 4R-style assumptions and response monitoring.", evidence: "Soil or crop evidence, crop stage, source assumptions, placement/timing considerations, constraints, and review measure.", criteria: ["Connects plan to evidence and crop demand.", "States assumptions and constraints.", "Defines response or risk monitoring."], remediationFocus: "Use the nutrient-plan evidence card before attempting the formal check again.", safetyBoundary: "Use current local laboratory interpretation, lawful product information, and authorised advice for any rate or product decision." },
  { moduleId: "acid-soil-causes-and-management", domainId: "soil-nutrient-stewardship", title: "Assess acid-soil risk", competencyStatement: "Use pH and field context to frame acid-soil risk and a measured management or referral pathway.", performanceTask: "Prepare a pH-risk interpretation note that distinguishes test evidence, crop context, and management uncertainty.", evidence: "Sample context, pH or related evidence, crop sensitivity, field variability, current interpretation source, and review plan.", criteria: ["Preserves sample and field context.", "Names the evidence limit.", "Uses a current local interpretation source."], remediationFocus: "Revisit sample quality and interpretation assumptions before planning a response.", safetyBoundary: "Do not prescribe amendment materials or rates without current local laboratory and authorised guidance." },
  { moduleId: "how-to-promote-soil-health", domainId: "soil-nutrient-stewardship", title: "Build soil-health improvement evidence", competencyStatement: "Select and review soil-health practices using observable soil-function and production evidence.", performanceTask: "Develop a soil-health trial or improvement note with baseline, practice, indicator, and review period.", evidence: "Baseline condition, selected practice, indicator, time frame, labour or cost constraint, and review evidence.", criteria: ["Names a measurable soil-function indicator.", "Connects practice to an observed need.", "Plans a realistic review period."], remediationFocus: "Reduce the plan to one practice and one indicator that can be revisited.", safetyBoundary: "Avoid universal soil-health claims; field response depends on context and needs review." },
  { moduleId: "collect-soil-samples-for-soil-testing", domainId: "soil-nutrient-stewardship", title: "Collect representative soil samples", competencyStatement: "Plan, collect, label, and document representative soil samples for a defined management question.", performanceTask: "Complete a representative sample plan and sample-chain record for field zones.", evidence: "Question, zones, depths, core route, exclusions, labels, date, tools, and laboratory hand-off record.", criteria: ["Matches sampling plan to decision.", "Prevents cross-zone or contamination bias.", "Preserves traceability from field to laboratory."], remediationFocus: "Repeat the representative-sampling measurement card and compare zone decisions.", safetyBoundary: "Follow current laboratory instructions and local interpretation protocols; do not create unverified sampling rules." },
  { moduleId: "nursery-for-vegetable-production", domainId: "nursery-establishment", title: "Inspect nursery quality", competencyStatement: "Assess nursery hygiene, seedling quality, and batch traceability before plants move to the field.", performanceTask: "Complete a nursery batch and daily quality check, then decide accept, hold, or seek support.", evidence: "Batch identity, hygiene or environment observations, seedling quality indicators, decision, and follow-up.", criteria: ["Keeps batch and condition evidence linked.", "Uses accept/hold reasoning.", "Records an escalation condition."], remediationFocus: "Use the nursery quality routine and document one complete inspection cycle.", safetyBoundary: "Do not make disease, chemical, or seed-treatment claims without verified evidence and authorised guidance." },
  { moduleId: "open-field-seedling-production", domainId: "nursery-establishment", title: "Manage open-field seedling production", competencyStatement: "Plan, observe, and review bare-root nursery production for uniformity and transplant readiness.", performanceTask: "Prepare an open-field nursery observation and readiness note.", evidence: "Seedbed or nursery context, emergence or uniformity observations, hygiene and weather conditions, readiness decision, and review.", criteria: ["Relates conditions to seedling quality.", "Records uniformity and readiness evidence.", "States what requires recheck before transplanting."], remediationFocus: "Practise identifying readiness evidence rather than relying on calendar age alone.", safetyBoundary: "Follow current seed, water, and plant-health requirements through authorised sources." },
  { moduleId: "protective-and-cellular-seedling-production", domainId: "nursery-establishment", title: "Manage protected cellular seedlings", competencyStatement: "Use media, tray, environment, and hardening evidence to judge protected-seedling readiness.", performanceTask: "Complete a protected-seedling quality and hardening check.", evidence: "Batch details, media or tray condition, environment observations, root or plant quality, hardening status, and acceptance decision.", criteria: ["Checks root and canopy quality together.", "Documents hardening evidence.", "Uses accept/hold/referral logic."], remediationFocus: "Repeat the quality pack routine with a complete batch record.", safetyBoundary: "Do not prescribe growing media formulas or inputs without crop, supplier, and local verification." },
  { moduleId: "seedling-production-planning", domainId: "nursery-establishment", title: "Plan seedling supply", competencyStatement: "Match seed, media, method, timing, and plant numbers to a production plan and risk controls.", performanceTask: "Prepare a seedling-production plan that links plant needs, timing, batch traceability, and contingency.", evidence: "Planting target, seed or batch source, method, media or tray assumption, timing, loss contingency, and review point.", criteria: ["Calculates needs transparently.", "Includes a loss or replacement contingency.", "Maintains batch traceability."], remediationFocus: "Rework the plan from final stand target back to nursery requirements.", safetyBoundary: "Verify seed quality, availability, and local requirements using current authorised sources." },
  { moduleId: "field-preparation-mulching-and-trellising", domainId: "nursery-establishment", title: "Prepare a crop-ready field", competencyStatement: "Assess field preparation, cover, and support systems against crop establishment and risk conditions.", performanceTask: "Create a field-readiness checklist for beds, mulch, trellising, water movement, and transplant timing.", evidence: "Field condition, crop stage, preparation observations, support or mulch decision, constraints, and review trigger.", criteria: ["Links preparation to crop and water conditions.", "Identifies operational constraints.", "Sets a readiness check before transplanting."], remediationFocus: "Use a simple crop-ready checklist before planning the next action.", safetyBoundary: "Refer structural, engineering, or high-risk equipment decisions to competent local support." },
  { moduleId: "transplanting", domainId: "nursery-establishment", title: "Establish transplants and review the stand", competencyStatement: "Prepare, execute, and assess transplanting with attention to seedling acceptance and early-stand recovery.", performanceTask: "Record a transplant acceptance and early-stand review.", evidence: "Seedling acceptance, field condition, transplant method, stand count or loss observation, cause uncertainty, and recheck.", criteria: ["Confirms readiness before planting.", "Documents early stand evidence.", "Sets an early-loss investigation trigger."], remediationFocus: "Repeat the transplant execution and early-stand recovery routine.", safetyBoundary: "Do not use unsupported transplant treatments or rates; verify current crop and label requirements." },
  { moduleId: "water-management", domainId: "water-irrigation", title: "Manage root-zone water evidence", competencyStatement: "Assess water-air balance and crop demand to select a low-risk, reviewable water-management next step.", performanceTask: "Complete a root-zone water observation and management record.", evidence: "Crop stage, root-zone observation, delivery or rainfall context, affected zones, decision rationale, and recheck.", criteria: ["Uses root-zone and crop evidence together.", "Compares zones where relevant.", "States a recheck condition."], remediationFocus: "Use the root-zone moisture and air measurement card and water record template.", safetyBoundary: "Do not prescribe irrigation amounts or schedules without local system, weather, soil, and crop evidence." },
  { moduleId: "irrigation-systems", domainId: "water-irrigation", title: "Compare irrigation-system fit", competencyStatement: "Compare irrigation-system performance and suitability using field evidence, crop needs, and operating constraints.", performanceTask: "Prepare an irrigation-system comparison for a stated field and crop context.", evidence: "Water source, system observations, crop stage, field variation, labour or energy constraint, and review measure.", criteria: ["Uses field performance evidence.", "Explains trade-offs.", "Names a measure that can confirm improvement."], remediationFocus: "Revisit the water-quality and delivery observations before comparing systems.", safetyBoundary: "Do not provide design specifications or unverified irrigation prescriptions without competent local assessment." },
  { moduleId: "drip-irrigation-system", domainId: "water-irrigation", title: "Assess drip-delivery performance", competencyStatement: "Measure and review drip delivery, uniformity, and maintenance evidence before changing practice.", performanceTask: "Complete a drip-delivery and uniformity check with a defined follow-up.", evidence: "System layout, delivery observations, comparison points, maintenance context, decision rationale, and recheck.", criteria: ["Uses repeatable comparison points.", "Records delivery variation.", "Sets a maintenance or referral boundary."], remediationFocus: "Use the drip delivery and uniformity measurement card before reattempting the check.", safetyBoundary: "Refer system design, pressure, and water-quality decisions when site evidence or competence is insufficient." },
  { moduleId: "vegetable-fertilisation", domainId: "soil-nutrient-stewardship", title: "Plan vegetable fertilisation from evidence", competencyStatement: "Use crop demand, soil evidence, source and placement considerations, and review indicators to plan vegetable fertilisation.", performanceTask: "Complete a vegetable-fertilisation record with 4R evidence and a response review.", evidence: "Crop stage, soil or crop evidence, source assumptions, placement/timing considerations, safety or label check, and review.", criteria: ["Connects action to field evidence.", "Makes source and timing assumptions visible.", "Defines response monitoring."], remediationFocus: "Complete the fertilisation record and 4R evidence check before reattempting the formal assessment.", safetyBoundary: "Product choice, rate, and legal conditions require current local laboratory, label, and authorised advice." },
  { moduleId: "field-care-and-maintenance", domainId: "crop-care-quality", title: "Maintain crop structure and market potential", competencyStatement: "Prioritise crop-care actions using canopy, crop stage, labour, quality, and follow-up evidence.", performanceTask: "Prepare a crop-care priority note for canopy, support, pollination, or quality maintenance.", evidence: "Crop stage, observed condition, labour or material constraint, priority action, quality indicator, and review date.", criteria: ["Prioritises a time-sensitive need.", "Connects action to market or crop quality.", "Includes a review indicator."], remediationFocus: "Reframe the task around one observable crop-care risk and one practical next action.", safetyBoundary: "Do not make pesticide, growth-regulator, or pollination claims without verified current sources and authority." },
  { moduleId: "harvesting-and-post-harvest-handling", domainId: "crop-care-quality", title: "Protect harvest and post-harvest quality", competencyStatement: "Identify the highest preventable harvest-to-buyer loss risk and implement a reviewable quality-control sequence.", performanceTask: "Complete a harvest handling and quality observation record.", evidence: "Maturity criteria, timing, tool/container condition, hygiene or shade observations, buyer requirement, and outcome measure.", criteria: ["Identifies a preventable loss point.", "Includes traceability or hygiene conditions.", "Measures quality or rejection outcome."], remediationFocus: "Use the harvest capstone evidence pack and record one complete handling sequence.", safetyBoundary: "Verify current food-safety, interval, buyer, and regulatory requirements through authorised sources." },
  { moduleId: "field-diagnosis-in-vegetable-crops", domainId: "crop-health-stewardship", title: "Frame a qualified field diagnosis", competencyStatement: "Separate patterns, symptoms, signs, contributing conditions, and uncertainty before naming a provisional explanation.", performanceTask: "Complete a structured field-diagnosis note with competing explanations and a safe next evidence step.", evidence: "Field pattern, affected/unaffected comparison, symptom or sign description, root/soil/water context, uncertainty, and referral/recheck.", criteria: ["Keeps visible evidence distinct from explanation.", "Names competing explanations.", "States a qualified next step or referral boundary."], remediationFocus: "Use the photo-annotation exercise and diagnosis-to-IPM capstone evidence model.", safetyBoundary: "A field observation or image cannot confirm a disease, cause, or treatment without appropriate verification." },
  { moduleId: "disease-identification-and-management", domainId: "crop-health-stewardship", title: "Interrupt disease risk with evidence", competencyStatement: "Use disease-cycle, field-pattern, crop-history, and uncertainty evidence to prioritise prevention and lawful escalation.", performanceTask: "Prepare a disease-risk decision note that separates prevention, monitoring, and conditions for referral or product consideration.", evidence: "Pattern, symptom/sign evidence, crop history, weather or water context, preventive actions, and escalation boundary.", criteria: ["Links actions to evidence and disease-cycle conditions.", "Prioritises prevention and monitoring.", "States what must be verified before escalation."], remediationFocus: "Revisit competing explanations and prevention steps before considering intervention options.", safetyBoundary: "Do not identify a pathogen or prescribe a product without qualified confirmation and current lawful label verification." },
  { moduleId: "insect-pests-and-mites-identification-and-management", domainId: "crop-health-stewardship", title: "Observe pest and beneficial evidence", competencyStatement: "Record injury, pest stage or count, beneficial organisms, field pattern, and uncertainty as distinct evidence.", performanceTask: "Complete a repeatable pest-and-beneficial observation record for a field zone.", evidence: "Sample unit, injury, pest evidence, beneficial evidence, crop stage, field pattern, and recheck route.", criteria: ["Separates pests, injury, and beneficials.", "Uses a repeatable observation unit.", "Avoids drawing a treatment conclusion from a single observation."], remediationFocus: "Use the quantified scouting protocol and visual annotation exercise before repeating the check.", safetyBoundary: "Do not convert an insect observation into a control decision without current threshold, crop, legal, and label verification." },
  { moduleId: "integrated-pest-management", domainId: "crop-health-stewardship", title: "Make a reviewable IPM decision", competencyStatement: "Use quantified scouting, prevention, beneficial evidence, and recheck logic to select an IPM next step.", performanceTask: "Complete a quantified scouting sheet and IPM decision rationale with a recheck or referral condition.", evidence: "Question, sampling route, counts or incidence, beneficials, pattern, decision rationale, uncertainty, and recheck.", criteria: ["Uses comparable sampling evidence.", "Retains beneficial-organism observations.", "Defines a decision boundary and review condition."], remediationFocus: "Complete the scouting protocol and printable scouting sheet before reattempting the module check.", safetyBoundary: "No universal threshold, treatment, or legal action is implied; verify current local conditions and authorised sources." },
  { moduleId: "responsible-use-of-pesticides", domainId: "crop-health-stewardship", title: "Recognise and escalate pesticide risk safely", competencyStatement: "Recognise unsafe pesticide situations, stop work, protect people and water, document facts, and use authorised channels.", performanceTask: "Complete the pesticide incident drill and a safety-focused evidence record.", evidence: "Observed hazard, stop-work action, area or water protection, label/employer/authorised channel check, factual record, and review.", criteria: ["Stops unsafe work promptly.", "Separates facts from assumptions.", "Uses current label-led and authorised escalation."], remediationFocus: "Repeat the pesticide incident drill and review the explicit non-prescriptive boundaries.", safetyBoundary: "This course does not provide medical treatment, cleanup, disposal, legal-reporting, product, rate, or local emergency instructions." },
  { moduleId: "weed-management", domainId: "crop-health-stewardship", title: "Plan evidence-led weed management", competencyStatement: "Use weed identity features, persistence, crop stage, field pattern, labour, and prevention evidence to prioritise management.", performanceTask: "Create a weed observation and management-sequence note with a safe escalation boundary.", evidence: "Sample area, density or distribution, morphology/persistence clues, crop stage, feasible cultural/physical options, and review measure.", criteria: ["Records weed evidence before action.", "Links persistence to management sequence.", "States a review or lawful escalation condition."], remediationFocus: "Repeat the weed-persistence scenario and field observation sequence.", safetyBoundary: "Verify current local weed-control, equipment, drift, legal, and label requirements before any product action." }
];
var moduleCompetencyByModuleId = Object.fromEntries(moduleCompetencies.map((competency) => [competency.moduleId, competency]));

// shared/competencyScoring.ts
var competencyScoreOptions = [
  { id: "not_yet", label: "Not yet evidenced", description: "The submitted evidence does not yet show this level consistently enough for the supervisor to confirm it." },
  { id: "developing", label: "Developing", description: "The learner shows a relevant start but needs more complete, clearer, or more reliable evidence." },
  { id: "demonstrated", label: "Demonstrated", description: "The submitted evidence meets the module criterion for this level in the stated context." }
];
var competencyScoringRequirements = {
  minimumEvidenceSummaryLength: 80,
  minimumTaskContextLength: 30,
  minimumReviewBoundaryLength: 30,
  minimumSupervisorFeedbackLength: 40,
  maximumEvidencePhotos: 4,
  maximumEvidencePhotoBytes: 15e5,
  acceptedEvidencePhotoTypes: ["image/jpeg", "image/png", "image/webp"],
  nonGatingBoundary: "Supervisor competency scoring supports developmental field-readiness review. It does not change module assessment scores, sequential gates, certification, or owner alerts."
};

// shared/fieldInquiryPeerReview.ts
var fieldInquiryPeerReviewRequirements = {
  minimumDecisionLength: 40,
  maximumDecisionLength: 1800,
  minimumReviewLength: 30,
  maximumReviewLength: 1200,
  maximumPairLabelLength: 80
};

// shared/fieldInquiryPeerReflections.ts
var fieldInquiryPeerReflectionRequirements = {
  minimumResponseLength: 30,
  maximumResponseLength: 1200
};

// shared/caseConferencePreparation.ts
var caseConferencePreparationRequirements = {
  maximumNoteLength: 2500,
  maximumMaterials: 3,
  maximumMaterialBytes: 3 * 1024 * 1024,
  acceptedMaterialTypes: [
    "application/pdf",
    "text/plain",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ],
  boundary: "Facilitator preparation notes and materials support voluntary case-conference preparation only. They do not change formal assessment scores, the 80% pass rule, sequential gates, competency scoring, certification, or owner alerts."
};

// shared/learnerExperience.ts
function newestByModule(entries) {
  return new Map(Object.entries(entries.reduce((latest, entry) => {
    if (!latest[entry.moduleId] || latest[entry.moduleId].submittedAt < entry.submittedAt) latest[entry.moduleId] = entry;
    return latest;
  }, {})));
}
function daysBetween(earlier, later) {
  return Math.max(0, Math.floor((later.getTime() - earlier.getTime()) / 864e5));
}
function buildLearnerExperience(input) {
  const now = input.now ?? /* @__PURE__ */ new Date();
  const passedModuleIds = new Set(input.passedModuleIds);
  const latestCompetencyByModule = newestByModule(input.competencyAssessments);
  const latestScenarioByModule = newestByModule(input.scenarioAttempts);
  const moduleAttempts = input.assessmentAttempts.map((attempt) => ({ attempt, module: getModuleForAssessment(attempt.assessmentId) })).filter((item) => Boolean(item.module));
  const latestAssessmentByModule = /* @__PURE__ */ new Map();
  moduleAttempts.forEach(({ attempt, module }) => {
    const current = latestAssessmentByModule.get(module.id);
    if (!current || current.submittedAt < attempt.submittedAt) latestAssessmentByModule.set(module.id, attempt);
  });
  const nextSteps = [];
  latestCompetencyByModule.forEach((assessment, moduleId) => {
    const competency = moduleCompetencyByModuleId[moduleId];
    if (!competency) return;
    if (assessment.status === "revision_requested") {
      nextSteps.push({ key: `revision-${assessment.id}`, moduleId, title: `Revise evidence: ${competency.title}`, reason: "A supervisor requested a clearer or more complete evidence submission. Review the feedback, then submit a fresh field-performance record.", actionLabel: "Open scorecard", href: `/competency-review/${moduleId}`, priority: "feedback" });
      return;
    }
    if (assessment.scorecard && Object.values(assessment.scorecard).some((score) => score !== "demonstrated")) {
      const levels = Object.entries(assessment.scorecard).filter(([, score]) => score !== "demonstrated").map(([level]) => level === "review-refer" ? "Review and refer" : level[0].toUpperCase() + level.slice(1));
      nextSteps.push({ key: `score-${assessment.id}`, moduleId, title: `Strengthen ${competency.title}`, reason: `${levels.join(" and ")} still needs stronger evidence. ${competency.remediationFocus}`, actionLabel: "Review scorecard", href: `/competency-review/${moduleId}`, priority: "remediation" });
    }
  });
  latestAssessmentByModule.forEach((attempt, moduleId) => {
    if (attempt.passed === "no") {
      const competency = moduleCompetencyByModuleId[moduleId];
      nextSteps.push({ key: `assessment-${moduleId}`, moduleId, title: `Rebuild evidence: ${competency?.title ?? "module assessment"}`, reason: `Your latest formal check was ${attempt.score}%. ${competency?.remediationFocus ?? "Revisit the module evidence before attempting the check again."}`, actionLabel: "Open module", href: `/course/${moduleId}`, priority: "remediation" });
    }
  });
  latestScenarioByModule.forEach((attempt, moduleId) => {
    if (attempt.passed === "no" && !nextSteps.some((step) => step.moduleId === moduleId && step.priority !== "review")) {
      nextSteps.push({ key: `scenario-${attempt.scenarioId}`, moduleId, title: "Rehearse the field decision", reason: `Your latest applied scenario scored ${attempt.score}%. Revisit the evidence checklist and try the decision practice again.`, actionLabel: "Open practice", href: `/scenarios/${attempt.scenarioId}`, priority: "practice" });
    }
  });
  const spacedReviewPrompts = moduleAttempts.filter(({ attempt }) => attempt.passed === "yes").sort((a, b) => b.attempt.submittedAt.getTime() - a.attempt.submittedAt.getTime()).filter(({ module }, index2, entries) => entries.findIndex((entry) => entry.module.id === module.id) === index2).slice(0, 4).map(({ attempt, module }) => {
    const elapsed = daysBetween(attempt.submittedAt, now);
    const targetDays = elapsed < 7 ? 7 : elapsed < 30 ? 30 : 60;
    const due = elapsed >= targetDays;
    return {
      moduleId: module.id,
      title: due ? `Revisit ${module.title}` : `Schedule a ${targetDays}-day review: ${module.title}`,
      detail: due ? "Use the field brief, scenario, or record prompt for a short retrieval review: retrieve the method from memory, then compare it with a current field decision." : `Your last successful formal check was ${elapsed} day${elapsed === 1 ? "" : "s"} ago. A short in-app retrieval review will be useful in ${Math.max(0, targetDays - elapsed)} day${Math.max(0, targetDays - elapsed) === 1 ? "" : "s"}.`,
      due,
      href: `/course/${module.id}`
    };
  });
  const transcript = competencyDomains.map((domain) => {
    const moduleIds = cropAdvisorCourse.modules.filter((module) => moduleCompetencyByModuleId[module.id]?.domainId === domain.id).map((module) => module.id);
    const assessed = moduleIds.map((moduleId) => latestCompetencyByModule.get(moduleId)).filter(Boolean);
    const scoreCounts = assessed.reduce((counts, assessment) => {
      Object.values(assessment.scorecard ?? {}).forEach((score) => {
        counts[score] = (counts[score] ?? 0) + 1;
      });
      return counts;
    }, {});
    return {
      ...domain,
      moduleCount: moduleIds.length,
      formalPassedCount: moduleIds.filter((moduleId) => passedModuleIds.has(moduleId)).length,
      supervisorEvidenceCount: assessed.length,
      demonstratedCount: scoreCounts.demonstrated ?? 0,
      developingCount: scoreCounts.developing ?? 0,
      notYetCount: scoreCounts.not_yet ?? 0
    };
  });
  const evidenceLibrary = [
    { id: "field-records", title: "Field records", count: input.evidenceCount.records, description: "Water, fertilisation, IPM, and other saved decision records.", href: "/records" },
    { id: "decision-practice", title: "Decision practice", count: input.evidenceCount.scenarios, description: "Completed applied field-scenario attempts.", href: "/scenarios" },
    { id: "competency-evidence", title: "Competency evidence", count: input.evidenceCount.competencySubmissions, description: "Private evidence submitted for supervisor scoring.", href: "/competencies" },
    { id: "competency-photos", title: "Field photo evidence", count: input.evidenceCount.competencyPhotos, description: "Learner-owned photos attached to module competency evidence.", href: "/competencies" },
    { id: "field-readiness", title: "Field readiness", count: input.evidenceCount.practicum + input.evidenceCount.capstones, description: "Practicum visits and integrated capstone evidence.", href: "/field-readiness" },
    { id: "reflections", title: "Competency reflections", count: input.evidenceCount.reflections, description: "Private scorecard and field-readiness reflections connected to competency development.", href: "/competency-reflections" },
    { id: "diagnosis-annotation", title: "Visual diagnosis reasoning", count: input.evidenceCount.annotations, description: "Completed photo-annotation evidence and feedback.", href: "/diagnosis-annotation" }
  ];
  const priorityOrder = { feedback: 0, remediation: 1, practice: 2, review: 3 };
  return {
    nextSteps: nextSteps.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]).slice(0, 5),
    transcript,
    spacedReviewPrompts,
    evidenceLibrary
  };
}

// shared/digitalFieldRecords.ts
var MAX_FIELD_RECORD_ENTRIES = 12;
var MAX_FIELD_RECORD_VALUE_LENGTH = 2e3;
var MAX_FIELD_RECORD_TITLE_LENGTH = 160;

// shared/fieldRecordTemplates.ts
var fieldRecordTemplates = {
  "input-source-quote-comparison": {
    id: "input-source-quote-comparison",
    moduleId: "cost-planning-and-decisions",
    title: "Input and Source Quote-Comparison Worksheet",
    shortTitle: "Quote comparison",
    purpose: "Compare like-for-like source quotes or service estimates against a stated production plan, retain the assumptions and terms, and identify the evidence needed before a cost is used in a decision.",
    useSteps: [
      "State the production objective, requested item or service scope, required specification, quantity, and unit before recording a quote.",
      "Record the source reference, quote date, stated charges, availability, delivery or collection terms, validity, and any quality or comparison gap; do not infer missing terms.",
      "Use the decision review to identify whether the quotes are comparable, what information could change the plan, and whether to revise, pause, or seek qualified support."
    ],
    setupFields: ["Farm or grower", "Production objective or activity", "Item or service scope and specification", "Required quantity and unit", "Quote request and comparison date"],
    recordColumns: ["Item or service and specification", "Source or quote reference", "Quantity and unit", "Quoted price and stated charges", "Availability, delivery, and validity", "Terms, quality check, and evidence gap"],
    reviewPrompts: ["Are these quotes genuinely comparable in scope, unit, quantity, condition, timing, and stated charges?", "Which uncertain cost or return assumption could change the plan, and what is the next verification, revision, pause, or qualified-support step?"],
    safetyNote: "This worksheet records comparison evidence; it does not endorse a supplier, product, service, specification, price, quantity, input, rate, timing, or purchase decision. Confirm current product, technical, market, financial, legal, and safety requirements through authorised local sources or qualified support before a consequential commitment."
  },
  "root-zone-comparison-record": {
    id: "root-zone-comparison-record",
    moduleId: "soil-and-nutrition",
    title: "Root-Zone Comparison Field Record",
    shortTitle: "Root-zone comparison",
    purpose: "Compare two meaningful crop areas from the surface through the root zone, preserve the evidence context, and identify the next check before a nutrient, irrigation, or soil-management decision is made.",
    useSteps: [
      "State the field question and select an affected or uncertain area plus a similar-stage reference or typical comparison area.",
      "Record the same visible surface, profile, root, moisture, crop, and management-context evidence for both areas; separate observations from explanations.",
      "Use the decision review to identify the evidence gap, repeat observation, authorised interpretation, or qualified referral needed next."
    ],
    setupFields: ["Farm or grower", "Field or management zone", "Crop and growth stage", "Field question or decision", "Reference and comparison area identifiers"],
    recordColumns: ["Date / observer", "Area and location", "Surface and crop pattern", "Profile, root, and pore observation", "Moisture / recent water or management context", "Comparison, uncertainty, and next evidence"],
    reviewPrompts: ["Which observations agree with the working explanation, and which observation challenges it?", "What is the lowest-risk next evidence step, and what would require a pause, recheck, or qualified referral?"],
    safetyNote: "This record supports observation and comparison only. It does not confirm a diagnosis or prescribe irrigation, drainage, fertiliser, amendment, product, dose, rate, timing, or field operation. Use current local laboratory interpretation, authorised guidance, and qualified support when a consequential decision is needed.",
    mapSketchPrompt: "Sketch the crop-walk route, reference and comparison areas, drainage or field-direction cues, and the marked observation positions. Add a simple key; record observations rather than a diagnosis."
  },
  "water-management-record": {
    id: "water-management-record",
    moduleId: "water-management",
    title: "Water Management Field Record",
    shortTitle: "Water record",
    purpose: "Record root-zone water conditions, irrigation decisions, drainage observations, and the follow-up evidence needed to protect crop roots.",
    useSteps: [
      "Complete the field and crop details before the irrigation or rain event is assessed.",
      "Record what was observed at the rooting depth, not only the surface condition.",
      "Use the review row to decide whether the next irrigation, drainage, or water-source action should change."
    ],
    setupFields: ["Farm or grower", "Field or management zone", "Crop and growth stage", "Soil texture or rooting constraint", "Irrigation system and water source"],
    recordColumns: ["Date / time", "Rainfall or irrigation event", "Root-zone moisture before / after", "Crop or drainage observation", "Action, duration, or volume", "Next review trigger"],
    reviewPrompts: ["What evidence shows the root zone has both usable water and air?", "What condition would require a change to timing, duration, drainage, or source?"],
    safetyNote: "Do not record an unsafe source as acceptable. Note water-quality concerns and follow local requirements before water contacts a food crop."
  },
  "fertilisation-record": {
    id: "fertilisation-record",
    moduleId: "vegetable-fertilisation",
    title: "Vegetable Fertilisation 4R Field Record",
    shortTitle: "Fertilisation record",
    purpose: "Document the evidence behind source, rate, timing, and placement so fertilisation responds to the field\u2019s limiting factor rather than a routine schedule.",
    useSteps: [
      "State the crop, stage, and soil or crop evidence before selecting an input.",
      "Record the product analysis and the actual field quantity in units that can be checked later.",
      "Review crop response and losses before repeating or changing the plan."
    ],
    setupFields: ["Farm or grower", "Field or management zone", "Crop and growth stage", "Soil-test or limiting-factor evidence", "Area and target yield context"],
    recordColumns: ["Date", "Source and label analysis", "Right rate / actual amount", "Right time and crop stage", "Right placement / soil condition", "Review observation and next action"],
    reviewPrompts: ["Which limiting factor is this action intended to correct?", "What crop, soil, loss, or safety evidence would require this 4R plan to be revised?"],
    safetyNote: "Follow the product label and local requirements. Keep fertiliser away from direct root contact where the crop or product guidance requires separation."
  },
  "integrated-pest-management-record": {
    id: "integrated-pest-management-record",
    moduleId: "integrated-pest-management",
    title: "Integrated Pest Management Field Record",
    shortTitle: "IPM record",
    purpose: "Turn scouting evidence into a prevention, monitoring, intervention, and review cycle that protects the crop and beneficial organisms.",
    useSteps: [
      "Identify the crop stage, field zone, pest or injury evidence, and beneficial organisms before choosing an intervention.",
      "Record the non-product actions and the decision rationale, not just a control method.",
      "Use the follow-up date and threshold or decision trigger to determine whether the plan worked."
    ],
    setupFields: ["Farm or grower", "Field or management zone", "Crop and growth stage", "Scouting date and observer", "Previous action or crop-history concern"],
    recordColumns: ["Pest, injury, or disease clue", "Location, incidence, and severity", "Beneficials / conducive conditions", "Prevention or non-product action", "Constrained escalation details", "Review date, trigger, and result"],
    reviewPrompts: ["What evidence confirms the target and the need for intervention?", "How will this action protect beneficial organisms and prevent the same pressure from recurring?"],
    safetyNote: "A crop-protection product is not a substitute for diagnosis, prevention, or monitoring. Any product action must be lawful, label-directed, target-specific, and recorded with its applicable interval and safety requirements."
  }
};
var fieldRecordByModuleId = Object.values(fieldRecordTemplates).reduce(
  (records, template) => ({ ...records, [template.moduleId]: template }),
  {}
);

// shared/fieldReadiness.ts
var fieldPracticumFields = [
  { key: "visitDate", label: "Visit date", hint: "Record the actual field-visit date." },
  { key: "visitVerification", label: "Visit verification or supervision status", hint: "Record whether this was a real, simulated, or supervised visit; include supervisor, grower, or host confirmation only where consent is given." },
  { key: "localityAndProductionContext", label: "Locality and production context", hint: "State wilaya or locality, crop, stage, production setting, soil or water context, and buyer or household purpose." },
  { key: "growerQuestion", label: "Grower question", hint: "Write the question or decision the grower needs help with in clear, neutral language." },
  { key: "growerInterviewNotes", label: "Grower interview notes", hint: "Record relevant history, priorities, labour or budget constraints, and what the grower has already tried; distinguish reported information from direct observation." },
  { key: "observationAndEvidence", label: "Observation and evidence", hint: "Separate what was observed from what was reported. Include field pattern, comparison plants or zones, roots or soil where relevant, weather, and records checked." },
  { key: "competingExplanations", label: "Competing explanations and uncertainty", hint: "Name at least two plausible explanations or state what cannot yet be concluded." },
  { key: "provisionalDiagnosis", label: "Provisional diagnosis or decision statement", hint: "State the leading interpretation as provisional, identify the evidence limit, and avoid treating it as a final diagnosis without verification." },
  { key: "recommendationAndRationale", label: "Recommendation and rationale", hint: "State the lowest-risk defensible next step and connect it to the evidence. Do not prescribe a product without lawful, label-directed verification." },
  { key: "communicationPlan", label: "Grower communication plan", hint: "Explain the action, cost or labour implication, safety condition, and how the grower can report back." },
  { key: "economicsAndRiskCheck", label: "Economics and risk check", hint: "Record a local cost, labour, market, loss, or affordability assumption and the risk if it proves wrong." },
  { key: "followUpTrigger", label: "Follow-up trigger", hint: "Name the observation, date, or threshold that will confirm, revise, or stop the recommendation." },
  { key: "followUpOutcome", label: "Follow-up outcome evidence", hint: "After review, record what changed, what did not, and whether the recommendation was confirmed, revised, stopped, or referred." },
  { key: "referralOrEscalationBoundary", label: "Referral or escalation boundary", hint: "State when to involve an extension specialist, laboratory, registered adviser, health professional, or competent authority." },
  { key: "localSourcesChecked", label: "Local sources checked", hint: "Record current extension, weather, buyer, market, label, or official regulatory sources checked and their dates." }
];
var fieldReadinessRubric = [
  { id: "evidence", label: "Evidence quality", description: "Uses direct observations, grower reports, records, and healthy or unaffected comparisons without mixing them." },
  { id: "uncertainty", label: "Uncertainty and decision boundary", description: "States what is provisional, what requires verification, and when to refer or escalate." },
  { id: "recommendation", label: "Safe, practical recommendation", description: "Prioritises the limiting factor and a low-risk action before constrained escalation." },
  { id: "local", label: "Local intelligence and economics", description: "Uses dated local weather, market, buyer, cost, labour, label, or official-source evidence." },
  { id: "communication", label: "Communication and ethics", description: "Explains the action respectfully, protects confidentiality, names consent needs, and avoids overpromising." },
  { id: "review", label: "Digital record and follow-up", description: "Creates a traceable record, review trigger, outcome check, and revision path." }
];
var capstoneCases = {
  "water-market-resilience": {
    id: "water-market-resilience",
    title: "Capstone: Water, crop stage, and a changing market window",
    setting: "An irrigated vegetable block has uneven water delivery, a sensitive flowering stage, and a buyer whose collection window may move after weather disruption.",
    decisionBrief: "Prepare a local, evidence-led advisory plan that protects root-zone function, avoids an uneconomic response, and creates a review path with the grower.",
    evidencePack: ["Root-zone moisture, drainage, delivery-uniformity, and source observations", "Crop stage, forecast, and current local weather information", "Buyer requirement, expected harvest window, labour capacity, and cost assumption", "Local source dates and uncertainty limits"],
    requiredDecisions: ["Identify the limiting factor and an immediate low-risk action", "Explain the water, crop-stage, climate, and economic trade-off", "State what cannot be concluded and when to refer or escalate", "Set a grower communication and follow-up plan"],
    responsePrompts: ["What evidence makes this the priority problem?", "What will you recommend now, and what will you not recommend yet?", "What local cost, buyer, or weather assumption affects the decision?", "What observation will confirm, revise, or stop the plan?"]
  },
  "diagnosis-to-ipm": {
    id: "diagnosis-to-ipm",
    title: "Capstone: Patchy crop decline under disease and pest pressure",
    setting: "A vegetable field has patchy yellowing, leaf injury, wet low areas, crop residue, and a grower request for an immediate spray recommendation.",
    decisionBrief: "Create a qualified diagnosis-to-IPM plan that protects the crop and beneficial organisms without claiming certainty beyond the evidence.",
    evidencePack: ["Affected and healthy comparison plants, roots, symptoms, signs, and field pattern", "Incidence, severity, beneficial organisms, weeds or residue, and crop stage", "Water, soil, weather, and recent management history", "Current legal and label verification requirement if escalation is considered"],
    requiredDecisions: ["Frame competing biotic and abiotic explanations", "Select prevention, monitoring, cultural, physical, or biological actions before constrained escalation", "State the exact condition for lawful product consideration or referral", "Explain the advice in language a grower can act on and review"],
    responsePrompts: ["Which observations support and weaken your leading explanation?", "What can be changed today without over-claiming diagnosis?", "What must be verified before a product decision?", "How will you protect beneficials and review the outcome?"]
  },
  "safe-input-and-economics": {
    id: "safe-input-and-economics",
    title: "Capstone: A proposed input purchase under pressure",
    setting: "A grower faces poor crop response and a retailer promotes a high-cost input. Field evidence is incomplete, labour is limited, and harvest is approaching.",
    decisionBrief: "Assess the recommendation as an agronomic, safety, affordability, and communication problem\u2014not only as an input choice.",
    evidencePack: ["Crop stage, root-zone evidence, soil or crop test availability, and prior input history", "Product label, crop-target fit, lawful status, safety and interval conditions where relevant", "Actual local price, quantity, labour, expected benefit, and downside risk", "Alternative lower-risk actions and evidence needed before spending"],
    requiredDecisions: ["Separate the field problem from the proposed product", "Build a simple cost, labour, benefit, and uncertainty comparison", "State product, PPE, water, label, and referral boundaries where applicable", "Agree a transparent recommendation and follow-up with the grower"],
    responsePrompts: ["What is the first evidence gap to close?", "Which assumption has the largest economic risk?", "What safety or legal condition makes the action unacceptable?", "How would you communicate a defer, test, or lower-cost decision respectfully?"]
  },
  "harvest-chain-and-buyer": {
    id: "harvest-chain-and-buyer",
    title: "Capstone: Protect quality from field to buyer",
    setting: "Mixed-maturity vegetables are harvested in rough containers at midday, shade is limited, water status is unclear, and a buyer has quality expectations.",
    decisionBrief: "Build a market-quality, food-safety, labour, and loss-control plan for the next harvest cycle.",
    evidencePack: ["Maturity criteria, harvest timing, tool and container condition", "Shade, cooling, cleaning, water, hygiene, and defect observations", "Buyer specification, price or rejection risk, labour, and transport context", "Applicable interval and traceability record check"],
    requiredDecisions: ["Prioritise the most preventable loss point", "Set a practical harvest-to-buyer handling sequence", "State food-safety and traceability conditions that cannot be skipped", "Measure quality outcome, labour, and buyer feedback at review"],
    responsePrompts: ["What hand-off creates the greatest current loss risk?", "Which adjustment is feasible with the team and materials available?", "What must be verified before product enters the market chain?", "What evidence would show improved quality or reduced rejection?"]
  },
  "climate-soil-and-weed-resilience": {
    id: "climate-soil-and-weed-resilience",
    title: "Capstone: Protect a crop through heat, runoff, and persistent weeds",
    setting: "A direct-seeded vegetable field faces variable heat, uneven runoff, early weed competition, flowering annual weeds, and persistent underground weed structures.",
    decisionBrief: "Develop a climate-resilient production response that links soil protection, water movement, weed persistence, labour, and safe escalation.",
    evidencePack: ["Field map, slope or runoff pattern, ground cover, soil condition, and crop stage", "Weather signal, water access, heat or drought exposure, and forecast source", "1 m\xB2 weed sample, density, morphology, flowering, and persistence evidence", "Labour, mulch, hand-removal, equipment, local cost, and any label safeguards"],
    requiredDecisions: ["Identify the linked water, soil, climate, and weed risks", "Prioritise timely cultural and physical actions that fit labour and crop stage", "Set a lawful escalation boundary and drift or equipment safeguards if relevant", "Create a local calendar, measurement, and follow-up plan"],
    responsePrompts: ["Which risk is most time-sensitive and why?", "How does the weed persistence mechanism change the sequence of action?", "What local weather, cost, or labour information must be updated?", "What result would show resilience has improved at the next review?"]
  }
};

// shared/trainingLogic.ts
function hasPassedAssessment(assessmentId, attempts) {
  return attempts.some((attempt) => attempt.assessmentId === assessmentId && attempt.passed);
}
function allModuleLessonsCompleted(moduleId, completedLessons) {
  const module = cropAdvisorCourse.modules.find((item) => item.id === moduleId);
  return Boolean(module && module.lessons.every((lesson) => completedLessons.has(lesson.id)));
}
function isLessonAccessible(lessonId, completedLessonIds, attempts) {
  const module = getModuleForLesson(lessonId);
  if (!module) return false;
  const lessonIndex = module.lessons.findIndex((lesson) => lesson.id === lessonId);
  if (lessonIndex < 0) return false;
  const completedLessons = new Set(completedLessonIds);
  if (module.index === 1 && lessonIndex === 0) return true;
  if (lessonIndex > 0) {
    return completedLessons.has(module.lessons[lessonIndex - 1].id);
  }
  const previousModule = cropAdvisorCourse.modules[module.index - 2];
  return Boolean(
    previousModule && hasPassedAssessment(previousModule.assessment.id, attempts)
  );
}
function isAssessmentAccessible(assessmentId, completedLessonIds, attempts) {
  const assessment = getAssessmentById(assessmentId);
  if (!assessment) return false;
  const completedLessons = new Set(completedLessonIds);
  if (assessment.kind === "final") {
    return cropAdvisorCourse.modules.every(
      (module2) => hasPassedAssessment(module2.assessment.id, attempts)
    );
  }
  const module = getModuleForAssessment(assessmentId);
  return Boolean(
    module && allModuleLessonsCompleted(module.id, completedLessons)
  );
}
function scoreAssessment(assessment, answers) {
  const results = assessment.questions.map((question) => {
    const selectedOptionId = answers[question.id] ?? null;
    const correct = selectedOptionId === question.correctOptionId;
    return {
      questionId: question.id,
      selectedOptionId,
      correctOptionId: question.correctOptionId,
      correct,
      feedback: correct ? question.feedback.correct : question.feedback.incorrect
    };
  });
  const correctCount = results.filter((result) => result.correct).length;
  const score = Math.round(correctCount / assessment.questions.length * 100);
  return {
    score,
    passed: score >= assessment.passMark,
    correctCount,
    totalQuestions: assessment.questions.length,
    results
  };
}
function shouldIssueCertificate(assessmentId, passed) {
  return assessmentId === cropAdvisorCourse.finalAssessment.id && passed;
}
function shouldNotifyOwnerOfCertification(assessmentId, passed, newlyIssued) {
  return shouldIssueCertificate(assessmentId, passed) && newlyIssued;
}
function buildTrainingOverview(records) {
  const completedLessons = new Set(records.completedLessonIds);
  const availableLessonIds = cropAdvisorCourse.modules.flatMap((module) => module.lessons).filter((lesson) => isLessonAccessible(lesson.id, records.completedLessonIds, records.attempts)).map((lesson) => lesson.id);
  const availableAssessmentIds = [
    ...cropAdvisorCourse.modules.map((module) => module.assessment.id),
    cropAdvisorCourse.finalAssessment.id
  ].filter(
    (assessmentId) => isAssessmentAccessible(assessmentId, records.completedLessonIds, records.attempts)
  );
  const passedAssessmentIds = [
    ...cropAdvisorCourse.modules.map((module) => module.assessment.id),
    cropAdvisorCourse.finalAssessment.id
  ].filter((assessmentId) => hasPassedAssessment(assessmentId, records.attempts));
  const latestScores = {};
  for (const attempt of records.attempts) {
    if (latestScores[attempt.assessmentId] === void 0) {
      latestScores[attempt.assessmentId] = attempt.score;
    }
  }
  const moduleStates = cropAdvisorCourse.modules.map((module) => {
    const completed = allModuleLessonsCompleted(module.id, completedLessons);
    const passed = hasPassedAssessment(module.assessment.id, records.attempts);
    const firstLessonAvailable = availableLessonIds.includes(module.lessons[0].id);
    return {
      id: module.id,
      title: module.title,
      eyebrow: module.eyebrow,
      description: module.description,
      completedLessons: module.lessons.filter((lesson) => completedLessons.has(lesson.id)).length,
      lessonCount: module.lessons.length,
      assessmentId: module.assessment.id,
      assessmentPassed: passed,
      assessmentReady: completed,
      locked: !firstLessonAvailable && !completed && !passed
    };
  });
  const totalSteps = cropAdvisorCourse.modules.flatMap((module) => module.lessons).length + cropAdvisorCourse.modules.length + 1;
  const completedSteps = completedLessons.size + cropAdvisorCourse.modules.filter(
    (module) => hasPassedAssessment(module.assessment.id, records.attempts)
  ).length + (hasPassedAssessment(cropAdvisorCourse.finalAssessment.id, records.attempts) ? 1 : 0);
  const progressPercent = Math.min(
    100,
    Math.round(completedSteps / totalSteps * 100)
  );
  let nextAction;
  if (!records.enrolled) {
    nextAction = {
      type: "enroll",
      id: cropAdvisorCourse.id,
      title: "Enroll in Crop Advisor Foundations",
      description: "Activate the pathway to begin the first field-based lesson.",
      href: "/course/advisory-practice"
    };
  } else {
    const nextLesson = cropAdvisorCourse.modules.flatMap((module) => module.lessons).find(
      (lesson) => !completedLessons.has(lesson.id) && availableLessonIds.includes(lesson.id)
    );
    const nextModuleAssessment = cropAdvisorCourse.modules.map((module) => module.assessment).find(
      (assessment) => !hasPassedAssessment(assessment.id, records.attempts) && availableAssessmentIds.includes(assessment.id)
    );
    if (nextLesson) {
      nextAction = {
        type: "lesson",
        id: nextLesson.id,
        title: nextLesson.title,
        description: "Continue the required learning sequence.",
        href: `/course/${getModuleForLesson(nextLesson.id)?.id}`
      };
    } else if (nextModuleAssessment) {
      nextAction = {
        type: "assessment",
        id: nextModuleAssessment.id,
        title: nextModuleAssessment.title,
        description: `Score ${nextModuleAssessment.passMark}% or higher to unlock the next requirement.`,
        href: `/assessment/${nextModuleAssessment.id}`
      };
    } else if (!hasPassedAssessment(cropAdvisorCourse.finalAssessment.id, records.attempts) && availableAssessmentIds.includes(cropAdvisorCourse.finalAssessment.id)) {
      nextAction = {
        type: "assessment",
        id: cropAdvisorCourse.finalAssessment.id,
        title: cropAdvisorCourse.finalAssessment.title,
        description: "Pass the final integrated assessment to qualify for certification.",
        href: `/assessment/${cropAdvisorCourse.finalAssessment.id}`
      };
    } else if (records.certificate) {
      nextAction = {
        type: "certificate",
        id: records.certificate.credentialId,
        title: "Your credential is ready",
        description: "Download your verification-ready Crop Advisor Foundations Certificate.",
        href: "/certificate"
      };
    } else {
      nextAction = {
        type: "complete",
        id: "course-complete",
        title: "Curriculum complete",
        description: "Your final assessment record is being prepared for certification.",
        href: "/dashboard"
      };
    }
  }
  return {
    course: {
      id: cropAdvisorCourse.id,
      title: cropAdvisorCourse.title,
      credentialName: cropAdvisorCourse.credentialName,
      duration: cropAdvisorCourse.duration,
      passMark: cropAdvisorCourse.passMark
    },
    enrolled: records.enrolled,
    completedLessonIds: Array.from(completedLessons),
    availableLessonIds,
    availableAssessmentIds,
    passedAssessmentIds,
    latestScores,
    moduleStates,
    progressPercent,
    completedSteps,
    totalSteps,
    nextAction,
    certificate: records.certificate
  };
}

// server/_core/notification.ts
import { TRPCError } from "@trpc/server";
var TITLE_MAX_LENGTH = 1200;
var CONTENT_MAX_LENGTH = 2e4;
var trimValue = (value) => value.trim();
var isNonEmptyString2 = (value) => typeof value === "string" && value.trim().length > 0;
var buildEndpointUrl = (baseUrl) => {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(
    "webdevtoken.v1.WebDevService/SendNotification",
    normalizedBase
  ).toString();
};
var validatePayload = (input) => {
  if (!isNonEmptyString2(input.title)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification title is required."
    });
  }
  if (!isNonEmptyString2(input.content)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notification content is required."
    });
  }
  const title = trimValue(input.title);
  const content = trimValue(input.content);
  if (title.length > TITLE_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification title must be at most ${TITLE_MAX_LENGTH} characters.`
    });
  }
  if (content.length > CONTENT_MAX_LENGTH) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Notification content must be at most ${CONTENT_MAX_LENGTH} characters.`
    });
  }
  return { title, content };
};
async function notifyOwner(payload) {
  const { title, content } = validatePayload(payload);
  if (!ENV.forgeApiUrl) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service URL is not configured."
    });
  }
  if (!ENV.forgeApiKey) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service API key is not configured."
    });
  }
  const endpoint = buildEndpointUrl(ENV.forgeApiUrl);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${ENV.forgeApiKey}`,
        "content-type": "application/json",
        "connect-protocol-version": "1"
      },
      body: JSON.stringify({ title, content })
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn(
        `[Notification] Failed to notify owner (${response.status} ${response.statusText})${detail ? `: ${detail}` : ""}`
      );
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[Notification] Error calling notification service:", error);
    return false;
  }
}

// server/storage.ts
function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;
  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set BUILT_IN_FORGE_API_URL and BUILT_IN_FORGE_API_KEY"
    );
  }
  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}
function normalizeKey(relKey) {
  return relKey.replace(/^\/+/, "");
}
function appendHashSuffix(relKey) {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}
async function storagePut(relKey, data, contentType = "application/octet-stream") {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = appendHashSuffix(normalizeKey(relKey));
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);
  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` }
  });
  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }
  const { url: s3Url } = await presignResp.json();
  if (!s3Url) throw new Error("Forge returned empty presign URL");
  const blob = typeof data === "string" ? new Blob([data], { type: contentType }) : new Blob([data], { type: contentType });
  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob
  });
  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }
  return { key, url: `/manus-storage/${key}` };
}

// server/_core/systemRouter.ts
import { z } from "zod";

// server/_core/trpc.ts
import { initTRPC, TRPCError as TRPCError2 } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;
var requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError2({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user
    }
  });
});
var protectedProcedure = t.procedure.use(requireUser);
var adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError2({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);

// server/_core/systemRouter.ts
var systemRouter = router({
  health: publicProcedure.input(
    z.object({
      timestamp: z.number().min(0, "timestamp cannot be negative")
    })
  ).query(() => ({
    ok: true
  })),
  notifyOwner: adminProcedure.input(
    z.object({
      title: z.string().min(1, "title is required"),
      content: z.string().min(1, "content is required")
    })
  ).mutation(async ({ input }) => {
    const delivered = await notifyOwner(input);
    return {
      success: delivered
    };
  })
});

// shared/timedAssessments.ts
var secondsPerTimedQuizQuestion = 90;
var minimumTimedQuizSeconds = 300;
function getTimedQuizLimitSeconds(assessment) {
  return Math.max(minimumTimedQuizSeconds, assessment.questions.length * secondsPerTimedQuizQuestion);
}
function resolveTimedQuizLimitSeconds(assessment, configuredLimitSeconds) {
  return configuredLimitSeconds ?? getTimedQuizLimitSeconds(assessment);
}
var minimumAdministratorTimedQuizSeconds = 60;
var maximumAdministratorTimedQuizSeconds = 14400;

// shared/exerciseProgress.ts
var fieldExerciseCatalog = [
  { route: "/crop-walk-lab", module: "Module 3", title: "Crop-Walk Evidence Lab" },
  { route: "/soil-sampling-audit", module: "Module 16", title: "Soil Sampling Quality Audit" },
  { route: "/field-layout-evidence-exercise", module: "Module 21", title: "Field Layout Evidence Exercise" },
  { route: "/root-zone-water-lab", module: "Module 23", title: "Root-Zone Water and Air Lab" },
  { route: "/drip-uniformity-lab", module: "Module 25", title: "Drip Uniformity Investigation Lab" },
  { route: "/fertilisation-planner", module: "Module 26", title: "Fertilisation Planning Lab" },
  { route: "/field-care-maintenance-exercise", module: "Module 27", title: "Routine Field-Care Evidence Exercise" },
  { route: "/harvest-quality-evidence-exercise", module: "Module 28", title: "Harvest Quality Evidence Exercise" },
  { route: "/field-diagnosis-board", module: "Module 29", title: "Field Diagnosis Evidence Board" },
  { route: "/disease-investigation-lab", module: "Module 30", title: "Disease Investigation Evidence Lab" },
  { route: "/pest-mite-observation-lab", module: "Module 31", title: "Pest and Mite Observation Lab" },
  { route: "/ipm-decision-exercise", module: "Module 32", title: "IPM Evidence-to-Decision Exercise" },
  { route: "/pesticide-readiness-exercise", module: "Module 33", title: "Pesticide-Use Readiness Exercise" },
  { route: "/weed-observation-exercise", module: "Module 34", title: "Integrated Weed Observation Exercise" }
];
var fieldExerciseRoutes = new Set(fieldExerciseCatalog.map((exercise) => exercise.route));
var maximumExercisePromptCount = 24;
function isFieldExerciseRoute(route) {
  return fieldExerciseRoutes.has(route);
}

// server/routers.ts
async function getOverviewForLearner(userId) {
  const records = await getLearningRecords(userId, cropAdvisorCourse.id);
  return buildTrainingOverview({
    enrolled: Boolean(records.enrollment),
    completedLessonIds: records.completions.map((completion) => completion.lessonId),
    attempts: records.attempts.map((attempt) => ({
      assessmentId: attempt.assessmentId,
      score: attempt.score,
      passed: attempt.passed === "yes",
      submittedAt: attempt.submittedAt
    })),
    certificate: records.certificate ? {
      credentialId: records.certificate.credentialId,
      recipientName: records.certificate.recipientName,
      finalScore: records.certificate.finalScore,
      issuedAt: records.certificate.issuedAt
    } : null
  });
}
var fieldRecordPayloadInput = z2.object({
  setup: z2.record(z2.string().max(160), z2.string().max(MAX_FIELD_RECORD_VALUE_LENGTH)),
  entries: z2.array(z2.record(z2.string().max(160), z2.string().max(MAX_FIELD_RECORD_ENTRIES))).max(MAX_FIELD_RECORD_ENTRIES),
  review: z2.array(z2.string().max(MAX_FIELD_RECORD_VALUE_LENGTH)).max(2)
});
var exerciseProgressEntryInput = z2.object({
  exerciseRoute: z2.string().min(1).max(160).refine(isFieldExerciseRoute, "Exercise route is not recognised."),
  completedPrompts: z2.number().int().min(0).max(maximumExercisePromptCount),
  totalPrompts: z2.number().int().min(1).max(maximumExercisePromptCount)
}).refine((entry) => entry.completedPrompts <= entry.totalPrompts, "Completed prompt count cannot exceed the prompt total.");
var fieldInquiryDecisionPayloadInput = z2.object({
  decisionQuestion: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumDecisionLength).max(fieldInquiryPeerReviewRequirements.maximumDecisionLength),
  observationPlan: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumDecisionLength).max(fieldInquiryPeerReviewRequirements.maximumDecisionLength),
  interpretation: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumDecisionLength).max(fieldInquiryPeerReviewRequirements.maximumDecisionLength),
  boundedNextAction: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumDecisionLength).max(fieldInquiryPeerReviewRequirements.maximumDecisionLength),
  recheckOrReferral: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumDecisionLength).max(fieldInquiryPeerReviewRequirements.maximumDecisionLength)
});
var fieldInquiryPeerReviewPayloadInput = z2.object({
  evidenceSeen: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumReviewLength).max(fieldInquiryPeerReviewRequirements.maximumReviewLength),
  questionToTest: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumReviewLength).max(fieldInquiryPeerReviewRequirements.maximumReviewLength),
  nextEvidenceSuggestion: z2.string().trim().min(fieldInquiryPeerReviewRequirements.minimumReviewLength).max(fieldInquiryPeerReviewRequirements.maximumReviewLength)
});
var fieldInquiryPeerReflectionPayloadInput = z2.object({
  learningTaken: z2.string().trim().min(fieldInquiryPeerReflectionRequirements.minimumResponseLength).max(fieldInquiryPeerReflectionRequirements.maximumResponseLength),
  revisedAction: z2.string().trim().min(fieldInquiryPeerReflectionRequirements.minimumResponseLength).max(fieldInquiryPeerReflectionRequirements.maximumResponseLength),
  nextEvidence: z2.string().trim().min(fieldInquiryPeerReflectionRequirements.minimumResponseLength).max(fieldInquiryPeerReflectionRequirements.maximumResponseLength)
});
function requireCourseModule(moduleId) {
  const module = cropAdvisorCourse.modules.find((item) => item.id === moduleId);
  if (!module) throw new TRPCError3({ code: "NOT_FOUND", message: "Course module not found." });
  return module;
}
function normaliseFieldInquiryDecisionPayload(payload) {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, value.trim()]));
}
function normaliseFieldInquiryPeerReviewPayload(payload) {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, value.trim()]));
}
function normaliseFieldInquiryPeerReflectionPayload(payload) {
  return Object.fromEntries(Object.entries(payload).map(([key, value]) => [key, value.trim()]));
}
function requireFieldRecordTemplate(templateId) {
  const template = fieldRecordTemplates[templateId];
  if (!template) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record template not found." });
  return template;
}
function normaliseFieldRecordPayload(templateId, payload) {
  const template = requireFieldRecordTemplate(templateId);
  return {
    setup: Object.fromEntries(template.setupFields.map((field) => [field, payload.setup[field]?.trim() ?? ""])),
    entries: payload.entries.map((entry) => Object.fromEntries(template.recordColumns.map((column) => [column, entry[column]?.trim() ?? ""]))),
    review: template.reviewPrompts.map((_, index2) => payload.review[index2]?.trim() ?? "")
  };
}
var fieldPracticumPayloadInput = z2.object({
  visitDate: z2.string().trim().max(32),
  visitVerification: z2.string().trim().max(2400),
  localityAndProductionContext: z2.string().trim().max(4e3),
  growerQuestion: z2.string().trim().max(2400),
  growerInterviewNotes: z2.string().trim().max(4e3),
  observationAndEvidence: z2.string().trim().max(5e3),
  competingExplanations: z2.string().trim().max(4e3),
  provisionalDiagnosis: z2.string().trim().max(4e3),
  recommendationAndRationale: z2.string().trim().max(5e3),
  communicationPlan: z2.string().trim().max(3200),
  economicsAndRiskCheck: z2.string().trim().max(3200),
  followUpTrigger: z2.string().trim().max(2400),
  followUpOutcome: z2.string().trim().max(3200),
  referralOrEscalationBoundary: z2.string().trim().max(2400),
  localSourcesChecked: z2.string().trim().max(3200),
  rubric: z2.record(z2.string().max(96), z2.number().int().min(0).max(4))
});
function normaliseFieldPracticumPayload(payload) {
  return {
    ...Object.fromEntries(fieldPracticumFields.map((field) => [field.key, payload[field.key]?.trim() ?? ""])),
    rubric: Object.fromEntries(fieldReadinessRubric.map((criterion) => [criterion.id, payload.rubric[criterion.id] ?? 0]))
  };
}
var capstonePayloadInput = z2.object({
  responses: z2.array(z2.string().trim().max(4e3)).max(5),
  selfReview: z2.string().trim().max(4e3),
  rubric: z2.record(z2.string().max(96), z2.number().int().min(0).max(4))
});
function normaliseCapstonePayload(capstoneId, payload) {
  const capstone = capstoneCases[capstoneId];
  if (!capstone) throw new TRPCError3({ code: "NOT_FOUND", message: "Capstone case not found." });
  return {
    responses: capstone.responsePrompts.map((_, index2) => payload.responses[index2]?.trim() ?? ""),
    selfReview: payload.selfReview.trim(),
    rubric: Object.fromEntries(fieldReadinessRubric.map((criterion) => [criterion.id, payload.rubric[criterion.id] ?? 0]))
  };
}
var annotationPinInput = z2.object({
  x: z2.number().min(0).max(100),
  y: z2.number().min(0).max(100),
  label: z2.enum(annotationLabelOptions.map((option) => option.id))
});
var annotationReviewPayloadInput = z2.object({
  rationale: z2.string().trim().min(annotationSupervisorReviewRequirements.minimumRationaleLength).max(4e3),
  cases: z2.array(z2.object({ caseId: z2.string().min(1).max(128), answer: z2.string().min(1).max(64), pins: z2.array(annotationPinInput).min(1).max(24) })).length(cropDiagnosisAnnotationCases.length)
});
function normaliseAnnotationReviewPayload(payload) {
  const submittedByCaseId = new Map(payload.cases.map((caseItem) => [caseItem.caseId, caseItem]));
  if (submittedByCaseId.size !== cropDiagnosisAnnotationCases.length) throw new TRPCError3({ code: "BAD_REQUEST", message: "Include one completed response for every visual case." });
  return {
    rationale: payload.rationale.trim(),
    cases: cropDiagnosisAnnotationCases.map((caseDefinition) => {
      const submitted = submittedByCaseId.get(caseDefinition.id);
      if (!submitted) throw new TRPCError3({ code: "BAD_REQUEST", message: "A visual case is missing from this submission." });
      if (!caseDefinition.options.some((option) => option.id === submitted.answer)) throw new TRPCError3({ code: "BAD_REQUEST", message: "An annotation answer is invalid." });
      const labels = new Set(submitted.pins.map((pin) => pin.label));
      if (caseDefinition.requiredLabels.some((label) => !labels.has(label))) throw new TRPCError3({ code: "BAD_REQUEST", message: "Mark every required evidence category before requesting review." });
      return { caseId: caseDefinition.id, answer: submitted.answer, pins: submitted.pins.map((pin) => ({ x: pin.x, y: pin.y, label: pin.label })) };
    })
  };
}
var competencyEvidenceSubmissionInput = z2.object({
  moduleId: z2.string().min(1).max(128),
  revisionOfAssessmentId: z2.number().int().positive().optional(),
  evidenceSummary: z2.string().trim().min(competencyScoringRequirements.minimumEvidenceSummaryLength).max(5e3),
  taskContext: z2.string().trim().min(competencyScoringRequirements.minimumTaskContextLength).max(3e3),
  reviewOrReferral: z2.string().trim().min(competencyScoringRequirements.minimumReviewBoundaryLength).max(3e3),
  attachments: z2.array(z2.object({ name: z2.string().trim().min(1).max(120), key: z2.string().min(1).max(320), url: z2.string().startsWith("/manus-storage/").max(400) })).max(competencyScoringRequirements.maximumEvidencePhotos).default([])
});
var competencyScorecardInput = z2.object(Object.fromEntries(competencyPerformanceLevels.map((level) => [level.id, z2.enum(competencyScoreOptions.map((option) => option.id))])));
function requireModuleCompetency(moduleId) {
  const competency = moduleCompetencyByModuleId[moduleId];
  if (!competency) throw new TRPCError3({ code: "NOT_FOUND", message: "Module competency not found." });
  return competency;
}
function normaliseCompetencyEvidenceSubmission(userId, payload) {
  requireModuleCompetency(payload.moduleId);
  const requiredPrefix = `competency-evidence/${userId}/${payload.moduleId}/`;
  const attachments = payload.attachments.map((attachment) => {
    if (!attachment.key.startsWith(requiredPrefix) || attachment.url !== `/manus-storage/${attachment.key}`) {
      throw new TRPCError3({ code: "FORBIDDEN", message: "Evidence photos must belong to your current module submission." });
    }
    return { name: attachment.name.trim(), key: attachment.key, url: attachment.url };
  });
  return { evidenceSummary: payload.evidenceSummary.trim(), taskContext: payload.taskContext.trim(), reviewOrReferral: payload.reviewOrReferral.trim(), attachments };
}
var competencyPhotoUploadInput = z2.object({
  moduleId: z2.string().min(1).max(128),
  name: z2.string().trim().min(1).max(120),
  contentType: z2.enum(competencyScoringRequirements.acceptedEvidencePhotoTypes),
  dataUrl: z2.string().min(32).max(Math.ceil(competencyScoringRequirements.maximumEvidencePhotoBytes * 1.4) + 128)
});
var caseConferenceMaterialInput = z2.object({
  name: z2.string().trim().min(1).max(120),
  key: z2.string().trim().min(1).max(360),
  url: z2.string().trim().min(1).max(480),
  contentType: z2.enum(caseConferencePreparationRequirements.acceptedMaterialTypes),
  sizeBytes: z2.number().int().positive().max(caseConferencePreparationRequirements.maximumMaterialBytes)
});
var caseConferenceMaterialUploadInput = z2.object({
  slotId: z2.number().int().positive(),
  name: z2.string().trim().min(1).max(120),
  contentType: z2.enum(caseConferencePreparationRequirements.acceptedMaterialTypes),
  dataUrl: z2.string().min(32).max(Math.ceil(caseConferencePreparationRequirements.maximumMaterialBytes * 1.4) + 128)
});
var scorecardReflectionInput = z2.object({
  feedbackObservation: z2.string().trim().min(scorecardReflectionRequirements.minimumResponseLength).max(scorecardReflectionRequirements.maximumResponseLength),
  revisedAction: z2.string().trim().min(scorecardReflectionRequirements.minimumResponseLength).max(scorecardReflectionRequirements.maximumResponseLength),
  nextEvidence: z2.string().trim().min(scorecardReflectionRequirements.minimumResponseLength).max(scorecardReflectionRequirements.maximumResponseLength)
});
function normaliseScorecardReflection(input) {
  return { feedbackObservation: input.feedbackObservation.trim(), revisedAction: input.revisedAction.trim(), nextEvidence: input.nextEvidence.trim() };
}
function decodeCompetencyPhoto(input) {
  const match = input.dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match || match[1] !== input.contentType) throw new TRPCError3({ code: "BAD_REQUEST", message: "Upload a JPEG, PNG, or WEBP image." });
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > competencyScoringRequirements.maximumEvidencePhotoBytes) throw new TRPCError3({ code: "PAYLOAD_TOO_LARGE", message: "Each evidence photo must be 1.5 MB or smaller." });
  return bytes;
}
function decodeCaseConferenceMaterial(input) {
  const match = input.dataUrl.match(/^data:([^;]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match || match[1] !== input.contentType) throw new TRPCError3({ code: "BAD_REQUEST", message: "Upload a PDF, text file, or DOCX preparation material." });
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > caseConferencePreparationRequirements.maximumMaterialBytes) throw new TRPCError3({ code: "PAYLOAD_TOO_LARGE", message: "Each preparation material must be 3 MB or smaller." });
  return bytes;
}
function normaliseCompetencyScorecard(scorecard) {
  return Object.fromEntries(competencyPerformanceLevels.map((level) => [level.id, scorecard[level.id]]));
}
var appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true };
    })
  }),
  training: router({
    overview: protectedProcedure.query(({ ctx }) => getOverviewForLearner(ctx.user.id)),
    enroll: protectedProcedure.mutation(async ({ ctx }) => {
      await enrollLearner(ctx.user.id, cropAdvisorCourse.id);
      return getOverviewForLearner(ctx.user.id);
    }),
    completeLesson: protectedProcedure.input(z2.object({ lessonId: z2.string().min(1) })).mutation(async ({ ctx, input }) => {
      if (!getLessonById(input.lessonId)) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Lesson not found." });
      }
      await enrollLearner(ctx.user.id, cropAdvisorCourse.id);
      const overview = await getOverviewForLearner(ctx.user.id);
      if (!overview.availableLessonIds.includes(input.lessonId)) {
        throw new TRPCError3({
          code: "FORBIDDEN",
          message: "Complete the required prerequisite before opening this lesson."
        });
      }
      await markLessonComplete(ctx.user.id, cropAdvisorCourse.id, input.lessonId);
      return getOverviewForLearner(ctx.user.id);
    }),
    assessmentTimeLimit: protectedProcedure.input(z2.object({ assessmentId: z2.string().min(1) })).query(async ({ ctx, input }) => {
      const assessment = getAssessmentById(input.assessmentId);
      if (!assessment) throw new TRPCError3({ code: "NOT_FOUND", message: "Assessment not found." });
      const overview = await getOverviewForLearner(ctx.user.id);
      if (!overview.availableAssessmentIds.includes(assessment.id)) {
        throw new TRPCError3({ code: "FORBIDDEN", message: "This assessment is not yet unlocked." });
      }
      const configuredLimit = await getAssessmentTimeLimitOverride(assessment.id);
      return { timeLimitSeconds: resolveTimedQuizLimitSeconds(assessment, configuredLimit?.timeLimitSeconds) };
    }),
    startTimedAssessment: protectedProcedure.input(z2.object({ assessmentId: z2.string().min(1) })).mutation(async ({ ctx, input }) => {
      const assessment = getAssessmentById(input.assessmentId);
      if (!assessment) throw new TRPCError3({ code: "NOT_FOUND", message: "Assessment not found." });
      await enrollLearner(ctx.user.id, cropAdvisorCourse.id);
      const overview = await getOverviewForLearner(ctx.user.id);
      if (!overview.availableAssessmentIds.includes(assessment.id)) {
        throw new TRPCError3({ code: "FORBIDDEN", message: "This assessment is not yet unlocked." });
      }
      const configuredLimit = await getAssessmentTimeLimitOverride(assessment.id);
      const session = await startTimedAssessmentSession({
        userId: ctx.user.id,
        courseSlug: cropAdvisorCourse.id,
        assessmentId: assessment.id,
        timeLimitSeconds: resolveTimedQuizLimitSeconds(assessment, configuredLimit?.timeLimitSeconds)
      });
      return {
        id: session.id,
        startedAt: session.startedAt,
        expiresAt: session.expiresAt,
        timeLimitSeconds: session.timeLimitSeconds
      };
    }),
    submitAssessment: protectedProcedure.input(
      z2.object({
        assessmentId: z2.string().min(1),
        timedSessionId: z2.number().int().positive(),
        answers: z2.record(z2.string(), z2.string())
      })
    ).mutation(async ({ ctx, input }) => {
      const assessment = getAssessmentById(input.assessmentId);
      if (!assessment) {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Assessment not found." });
      }
      await enrollLearner(ctx.user.id, cropAdvisorCourse.id);
      const beforeSubmission = await getOverviewForLearner(ctx.user.id);
      if (!beforeSubmission.availableAssessmentIds.includes(assessment.id)) {
        throw new TRPCError3({
          code: "FORBIDDEN",
          message: "This assessment is not yet unlocked."
        });
      }
      const validSession = await consumeUnexpiredTimedAssessmentSession({
        id: input.timedSessionId,
        userId: ctx.user.id,
        courseSlug: cropAdvisorCourse.id,
        assessmentId: assessment.id
      });
      if (!validSession) {
        throw new TRPCError3({
          code: "PRECONDITION_FAILED",
          message: "This timed quiz session has expired or was already submitted. Begin a new attempt to continue."
        });
      }
      const result = scoreAssessment(assessment, input.answers);
      await recordAssessmentAttempt({
        userId: ctx.user.id,
        courseSlug: cropAdvisorCourse.id,
        assessmentId: assessment.id,
        score: result.score,
        passed: result.passed,
        answers: input.answers
      });
      let certificate = null;
      let ownerNotified = false;
      if (shouldIssueCertificate(assessment.id, result.passed)) {
        const issuance = await issueCertificateIfNeeded({
          userId: ctx.user.id,
          courseSlug: cropAdvisorCourse.id,
          recipientName: ctx.user.name ?? "Crop Advisor Learner",
          finalScore: result.score
        });
        certificate = issuance.certificate;
        if (certificate && shouldNotifyOwnerOfCertification(
          assessment.id,
          result.passed,
          issuance.newlyIssued
        )) {
          ownerNotified = await notifyOwner({
            title: "Crop Advisor certification earned",
            content: `${certificate.recipientName} earned the Crop Advisor Foundations Certificate with a final assessment score of ${certificate.finalScore}%. Credential ID: ${certificate.credentialId}.`
          });
        }
      }
      return {
        ...result,
        certificate,
        ownerNotified,
        overview: await getOverviewForLearner(ctx.user.id)
      };
    })
  }),
  exerciseProgress: router({
    mine: protectedProcedure.query(({ ctx }) => listLearnerExerciseProgress(ctx.user.id)),
    sync: protectedProcedure.input(z2.object({ progress: z2.array(exerciseProgressEntryInput).max(14).refine((progress) => new Set(progress.map((entry) => entry.exerciseRoute)).size === progress.length, "Include each exercise only once.") })).mutation(({ ctx, input }) => mergeLearnerExerciseProgress({ userId: ctx.user.id, progress: input.progress }))
  }),
  exerciseSummaryShares: router({
    mine: protectedProcedure.query(({ ctx }) => listLearnerExerciseSummaryShares(ctx.user.id)),
    unread: protectedProcedure.query(({ ctx }) => listUnreadReviewedLearnerExerciseSummaries(ctx.user.id)),
    markReviewedRead: protectedProcedure.input(z2.object({ ids: z2.array(z2.number().int().positive()).max(14).optional() })).mutation(({ ctx, input }) => markReviewedLearnerExerciseSummariesRead(ctx.user.id, input.ids)),
    share: protectedProcedure.input(z2.object({ exerciseRoute: z2.string().min(1).max(160).refine(isFieldExerciseRoute, "Exercise route is not recognised.") })).mutation(async ({ ctx, input }) => {
      const share = await shareLearnerExerciseSummary(ctx.user.id, input.exerciseRoute);
      if (!share) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Open and begin this voluntary exercise before sharing its completion summary." });
      return share;
    }),
    revoke: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const revoked = await revokeLearnerExerciseSummaryShare(ctx.user.id, input.id);
      if (!revoked) throw new TRPCError3({ code: "NOT_FOUND", message: "Active voluntary exercise share not found." });
      return { revoked: true };
    }),
    facilitatorQueue: adminProcedure.query(() => listActiveLearnerExerciseSummarySharesForFacilitator()),
    acknowledge: adminProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const acknowledged = await acknowledgeLearnerExerciseSummaryShare(ctx.user.id, input.id);
      if (!acknowledged) throw new TRPCError3({ code: "NOT_FOUND", message: "Active learner-selected exercise summary not found." });
      return { acknowledged: true };
    })
  }),
  fieldInquiryPeerReview: router({
    mine: protectedProcedure.input(z2.object({ moduleId: z2.string().min(1).max(128) })).query(async ({ ctx, input }) => {
      requireCourseModule(input.moduleId);
      const decision = await getFieldInquiryDecisionForOwner(ctx.user.id, input.moduleId);
      if (!decision) return { decision: null, shares: [] };
      const shares = await listFieldInquiryPeerSharesForOwner(ctx.user.id, decision.id);
      return { decision, shares: shares ?? [] };
    }),
    saveDecision: protectedProcedure.input(z2.object({ moduleId: z2.string().min(1).max(128), payload: fieldInquiryDecisionPayloadInput })).mutation(async ({ ctx, input }) => {
      requireCourseModule(input.moduleId);
      const decision = await upsertFieldInquiryDecision({ userId: ctx.user.id, moduleId: input.moduleId, payload: normaliseFieldInquiryDecisionPayload(input.payload) });
      if (!decision) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR", message: "Field Inquiry decision could not be saved." });
      return decision;
    }),
    createPair: protectedProcedure.input(z2.object({ decisionId: z2.number().int().positive(), pairLabel: z2.string().trim().max(fieldInquiryPeerReviewRequirements.maximumPairLabelLength).optional() })).mutation(async ({ ctx, input }) => {
      const share = await createFieldInquiryPeerShare({ ownerUserId: ctx.user.id, decisionId: input.decisionId, pairLabel: input.pairLabel });
      if (!share) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "This Field Inquiry is unavailable or already has an active paired peer-review link. Revoke the existing link before creating another." });
      return share;
    }),
    revokePair: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const revoked = await revokeFieldInquiryPeerShare(ctx.user.id, input.id);
      if (!revoked) throw new TRPCError3({ code: "NOT_FOUND", message: "Active peer pair not found." });
      return { revoked: true };
    }),
    peerView: protectedProcedure.input(z2.object({ shareToken: z2.string().min(16).max(64) })).query(async ({ ctx, input }) => {
      const active = await getActiveFieldInquiryPeerShare(input.shareToken);
      if (!active) throw new TRPCError3({ code: "NOT_FOUND", message: "This peer-review link is unavailable or has been revoked." });
      if (active.share.ownerUserId === ctx.user.id) throw new TRPCError3({ code: "FORBIDDEN", message: "Open your own Field Inquiry from the module page instead of reviewing it as a peer." });
      if (active.share.reviewedAt && active.share.reviewerUserId !== ctx.user.id) throw new TRPCError3({ code: "FORBIDDEN", message: "This paired review has already been completed." });
      const module = requireCourseModule(active.decision.moduleId);
      return { module: { id: module.id, title: module.title, eyebrow: module.eyebrow }, decision: { id: active.decision.id, moduleId: active.decision.moduleId, payload: active.decision.payload, createdAt: active.decision.createdAt, updatedAt: active.decision.updatedAt }, share: { id: active.share.id, pairLabel: active.share.pairLabel, reviewedAt: active.share.reviewedAt, reviewerUserId: active.share.reviewerUserId } };
    }),
    submitPeerFeedback: protectedProcedure.input(z2.object({ shareToken: z2.string().min(16).max(64), feedback: fieldInquiryPeerReviewPayloadInput })).mutation(async ({ ctx, input }) => {
      const submitted = await submitFieldInquiryPeerReview({ shareToken: input.shareToken, reviewerUserId: ctx.user.id, reviewerName: ctx.user.name ?? "Paired learner", feedback: normaliseFieldInquiryPeerReviewPayload(input.feedback) });
      if (!submitted) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "This paired review is unavailable, already completed, or cannot be submitted by the decision owner." });
      return { submitted: true };
    }),
    reflection: protectedProcedure.input(z2.object({ shareId: z2.number().int().positive() })).query(async ({ ctx, input }) => ({ reflection: await getFieldInquiryPeerReflectionForOwner({ ownerUserId: ctx.user.id, shareId: input.shareId }) })),
    saveReflection: protectedProcedure.input(z2.object({ shareId: z2.number().int().positive(), payload: fieldInquiryPeerReflectionPayloadInput })).mutation(async ({ ctx, input }) => {
      const reflection = await saveFieldInquiryPeerReflectionForOwner({ ownerUserId: ctx.user.id, shareId: input.shareId, payload: normaliseFieldInquiryPeerReflectionPayload(input.payload) });
      if (!reflection) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "A reflection can be saved only by the decision owner after completed peer feedback." });
      return reflection;
    })
  }),
  assessmentTiming: router({
    list: adminProcedure.query(() => listAssessmentTimeLimitOverrides()),
    set: adminProcedure.input(z2.object({ assessmentId: z2.string().min(1).max(128), timeLimitSeconds: z2.number().int().min(minimumAdministratorTimedQuizSeconds).max(maximumAdministratorTimedQuizSeconds).nullable() })).mutation(async ({ ctx, input }) => {
      const assessment = getAssessmentById(input.assessmentId);
      if (!assessment || assessment.kind !== "module") {
        throw new TRPCError3({ code: "NOT_FOUND", message: "Module assessment not found." });
      }
      if (input.timeLimitSeconds === null) {
        await clearAssessmentTimeLimitOverride(assessment.id);
        return { assessmentId: assessment.id, timeLimitSeconds: null };
      }
      const saved = await saveAssessmentTimeLimitOverride({ assessmentId: assessment.id, timeLimitSeconds: input.timeLimitSeconds, updatedByUserId: ctx.user.id });
      if (!saved) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR", message: "Time limit could not be saved." });
      return saved;
    })
  }),
  caseConferences: router({
    list: protectedProcedure.query(({ ctx }) => listCaseConferenceSlotsForLearner(ctx.user.id)),
    reserve: protectedProcedure.input(z2.object({ slotId: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      await reserveCaseConferenceSlot(ctx.user.id, input.slotId);
      return { reserved: true };
    }),
    cancelReservation: protectedProcedure.input(z2.object({ slotId: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      await cancelCaseConferenceReservation(ctx.user.id, input.slotId);
      return { cancelled: true };
    }),
    adminList: adminProcedure.query(() => listCaseConferenceSlotsForAdmin()),
    createSlot: adminProcedure.input(z2.object({ title: z2.string().trim().min(3).max(160), startsAt: z2.coerce.date(), endsAt: z2.coerce.date(), capacity: z2.number().int().min(1).max(24) })).mutation(async ({ ctx, input }) => ({ id: await createCaseConferenceSlot({ ...input, facilitatorUserId: ctx.user.id }) })),
    cancelSlot: adminProcedure.input(z2.object({ slotId: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      await cancelCaseConferenceSlot(ctx.user.id, input.slotId);
      return { cancelled: true };
    }),
    uploadPreparationMaterial: adminProcedure.input(caseConferenceMaterialUploadInput).mutation(async ({ ctx, input }) => {
      await assertCaseConferenceSlotFacilitator(ctx.user.id, input.slotId);
      const safeName = input.name.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 96) || "conference-material";
      const bytes = decodeCaseConferenceMaterial(input);
      const stored = await storagePut(`case-conference-materials/${ctx.user.id}/${input.slotId}/${safeName}`, bytes, input.contentType);
      return { name: input.name, key: stored.key, url: stored.url, contentType: input.contentType, sizeBytes: bytes.length };
    }),
    savePreparation: adminProcedure.input(z2.object({ slotId: z2.number().int().positive(), notes: z2.string().trim().max(caseConferencePreparationRequirements.maximumNoteLength).nullable(), materials: z2.array(caseConferenceMaterialInput).max(caseConferencePreparationRequirements.maximumMaterials) })).mutation(async ({ ctx, input }) => {
      const prefix = `case-conference-materials/${ctx.user.id}/${input.slotId}/`;
      if (input.materials.some((material) => !material.key.startsWith(prefix) || material.url !== `/manus-storage/${material.key}`)) throw new TRPCError3({ code: "BAD_REQUEST", message: "Preparation materials must be uploaded by this facilitator for this conference slot." });
      await saveCaseConferencePreparation({ facilitatorUserId: ctx.user.id, slotId: input.slotId, notes: input.notes?.trim() || null, materials: input.materials });
      return { saved: true };
    })
  }),
  fieldRecords: router({
    list: protectedProcedure.input(z2.object({ templateId: z2.string().min(1).max(96) })).query(({ ctx, input }) => {
      requireFieldRecordTemplate(input.templateId);
      return listFieldRecords(ctx.user.id, input.templateId);
    }),
    get: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).query(async ({ ctx, input }) => {
      const record = await getFieldRecord(ctx.user.id, input.id);
      if (!record) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record not found." });
      return record;
    }),
    compare: protectedProcedure.input(z2.object({ ids: z2.array(z2.number().int().positive()).length(2).refine((ids) => new Set(ids).size === 2, "Choose two different records.") })).query(async ({ ctx, input }) => {
      const records = await getFieldRecordsForOwner(ctx.user.id, input.ids);
      if (!records) throw new TRPCError3({ code: "NOT_FOUND", message: "One or more selected field records are unavailable." });
      return records;
    }),
    save: protectedProcedure.input(z2.object({
      id: z2.number().int().positive().optional(),
      templateId: z2.string().min(1).max(96),
      title: z2.string().trim().max(MAX_FIELD_RECORD_TITLE_LENGTH).optional(),
      payload: fieldRecordPayloadInput
    })).mutation(async ({ ctx, input }) => {
      const template = requireFieldRecordTemplate(input.templateId);
      const record = await saveFieldRecord({
        id: input.id,
        userId: ctx.user.id,
        templateId: template.id,
        title: input.title?.trim() || template.shortTitle,
        payload: normaliseFieldRecordPayload(template.id, input.payload)
      });
      if (!record) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record not found." });
      return record;
    }),
    delete: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const deleted = await deleteFieldRecord(ctx.user.id, input.id);
      if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record not found." });
      return { success: true };
    })
  }),
  scenarios: router({
    list: publicProcedure.query(() => Object.values(appliedScenarios)),
    submit: protectedProcedure.input(z2.object({ scenarioId: z2.string().min(1).max(128), answers: z2.record(z2.string(), z2.string()) })).mutation(async ({ ctx, input }) => {
      const scenario = appliedScenarios[input.scenarioId];
      if (!scenario) throw new TRPCError3({ code: "NOT_FOUND", message: "Scenario not found." });
      const result = scoreAppliedScenario(scenario, input.answers);
      await recordScenarioAttempt({
        userId: ctx.user.id,
        moduleId: scenario.moduleId,
        scenarioId: scenario.id,
        score: result.score,
        passed: result.passed,
        answers: input.answers
      });
      return result;
    })
  }),
  annotationReviews: router({
    mine: protectedProcedure.query(({ ctx }) => listMyCropDiagnosisAnnotationReviews(ctx.user.id)),
    submit: protectedProcedure.input(annotationReviewPayloadInput).mutation(async ({ ctx, input }) => {
      const review = await createCropDiagnosisAnnotationReviewSubmission({ userId: ctx.user.id, payload: normaliseAnnotationReviewPayload(input) });
      if (!review) throw new TRPCError3({ code: "INTERNAL_SERVER_ERROR", message: "Unable to save this review request." });
      return review;
    }),
    queue: adminProcedure.query(() => listCropDiagnosisAnnotationReviewsForSupervisor()),
    provideFeedback: adminProcedure.input(z2.object({ id: z2.number().int().positive(), status: z2.enum(["reviewed", "revision_requested"]), feedback: z2.string().trim().min(annotationSupervisorReviewRequirements.minimumFeedbackLength).max(4e3) })).mutation(async ({ ctx, input }) => {
      const saved = await submitCropDiagnosisAnnotationSupervisorFeedback({ id: input.id, supervisorUserId: ctx.user.id, supervisorName: ctx.user.name?.trim() || "Course supervisor", status: input.status, feedback: input.feedback.trim() });
      if (!saved) throw new TRPCError3({ code: "NOT_FOUND", message: "Annotation review request not found." });
      return { success: true };
    })
  }),
  annotationNotifications: router({
    list: protectedProcedure.query(({ ctx }) => listCropDiagnosisAnnotationNotificationStates(ctx.user.id)),
    markRead: protectedProcedure.input(z2.object({ ids: z2.array(z2.number().int().positive()).min(1).max(50).optional() }).optional()).mutation(async ({ ctx, input }) => ({ updated: await markCropDiagnosisAnnotationFeedbackRead(ctx.user.id, input?.ids) }))
  }),
  competencyAssessments: router({
    mine: protectedProcedure.query(({ ctx }) => listMyCompetencyAssessments(ctx.user.id)),
    submit: protectedProcedure.input(competencyEvidenceSubmissionInput).mutation(async ({ ctx, input }) => {
      const assessment = await createCompetencyAssessmentSubmission({ userId: ctx.user.id, moduleId: input.moduleId, revisionOfAssessmentId: input.revisionOfAssessmentId, payload: normaliseCompetencyEvidenceSubmission(ctx.user.id, input) });
      if (!assessment) throw new TRPCError3({ code: input.revisionOfAssessmentId ? "BAD_REQUEST" : "INTERNAL_SERVER_ERROR", message: input.revisionOfAssessmentId ? "This revision request is not available or already has revised evidence." : "Unable to save this competency evidence request." });
      return assessment;
    }),
    uploadPhoto: protectedProcedure.input(competencyPhotoUploadInput).mutation(async ({ ctx, input }) => {
      requireModuleCompetency(input.moduleId);
      const safeName = input.name.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 96) || "field-evidence";
      const stored = await storagePut(`competency-evidence/${ctx.user.id}/${input.moduleId}/${safeName}`, decodeCompetencyPhoto(input), input.contentType);
      return { name: input.name.trim(), key: stored.key, url: stored.url };
    }),
    queue: adminProcedure.query(() => listCompetencyAssessmentsForSupervisor()),
    comparison: protectedProcedure.input(z2.object({ assessmentId: z2.number().int().positive() })).query(async ({ ctx, input }) => {
      const comparison = await getCompetencyEvidenceComparisonForLearner(ctx.user.id, input.assessmentId);
      if (!comparison) throw new TRPCError3({ code: "NOT_FOUND", message: "This private revision comparison is not available." });
      return comparison;
    }),
    supervisorComparison: adminProcedure.input(z2.object({ assessmentId: z2.number().int().positive() })).query(async ({ input }) => getCompetencyEvidenceComparisonForSupervisor(input.assessmentId)),
    score: adminProcedure.input(z2.object({ id: z2.number().int().positive(), status: z2.enum(["scored", "revision_requested"]), scorecard: competencyScorecardInput, feedback: z2.string().trim().min(competencyScoringRequirements.minimumSupervisorFeedbackLength).max(5e3) })).mutation(async ({ ctx, input }) => {
      const saved = await submitSupervisorCompetencyScore({ id: input.id, supervisorUserId: ctx.user.id, supervisorName: ctx.user.name?.trim() || "Course supervisor", status: input.status, scorecard: normaliseCompetencyScorecard(input.scorecard), feedback: input.feedback.trim() });
      if (!saved) throw new TRPCError3({ code: "NOT_FOUND", message: "Competency evidence request not found." });
      return { success: true };
    }),
    reflection: protectedProcedure.input(z2.object({ assessmentId: z2.number().int().positive() })).query(async ({ ctx, input }) => {
      const result = await getScorecardReflectionForLearner(ctx.user.id, input.assessmentId);
      if (!result) throw new TRPCError3({ code: "NOT_FOUND", message: "This private scorecard was not found." });
      return result;
    }),
    saveReflection: protectedProcedure.input(z2.object({ assessmentId: z2.number().int().positive(), reflection: scorecardReflectionInput })).mutation(async ({ ctx, input }) => {
      const reflection = await saveScorecardReflectionForLearner({ userId: ctx.user.id, assessmentId: input.assessmentId, reflection: normaliseScorecardReflection(input.reflection) });
      if (!reflection) throw new TRPCError3({ code: "NOT_FOUND", message: "A scored private scorecard is required before saving this reflection." });
      return reflection;
    }),
    supervisorReflection: adminProcedure.input(z2.object({ assessmentId: z2.number().int().positive() })).query(({ input }) => getScorecardReflectionForSupervisor(input.assessmentId))
  }),
  competencyNotifications: router({
    list: protectedProcedure.query(({ ctx }) => listCompetencyAssessmentNotificationStates(ctx.user.id)),
    markRead: protectedProcedure.input(z2.object({ ids: z2.array(z2.number().int().positive()).min(1).max(50).optional() }).optional()).mutation(async ({ ctx, input }) => ({ updated: await markCompetencyAssessmentFeedbackRead(ctx.user.id, input?.ids) }))
  }),
  learnerExperience: router({
    overview: protectedProcedure.query(async ({ ctx }) => {
      const [learningRecords, scenarioAttempts2, competencyAssessments2, fieldRecords2, practicumEntries, capstoneEntries, annotationReviews, reflections] = await Promise.all([
        getLearningRecords(ctx.user.id, cropAdvisorCourse.id),
        listScenarioAttempts(ctx.user.id),
        listMyCompetencyAssessments(ctx.user.id),
        listAllFieldRecords(ctx.user.id),
        listFieldPracticumEntries(ctx.user.id),
        listCapstoneSubmissions(ctx.user.id),
        listMyCropDiagnosisAnnotationReviews(ctx.user.id),
        listLearnerReflections(ctx.user.id)
      ]);
      const overview = await getOverviewForLearner(ctx.user.id);
      return buildLearnerExperience({
        passedModuleIds: overview.moduleStates.filter((state) => state.assessmentPassed).map((state) => state.id),
        assessmentAttempts: learningRecords.attempts,
        scenarioAttempts: scenarioAttempts2,
        competencyAssessments: competencyAssessments2,
        evidenceCount: {
          records: fieldRecords2.length,
          scenarios: scenarioAttempts2.length,
          practicum: practicumEntries.length,
          capstones: capstoneEntries.length,
          annotations: annotationReviews.length,
          competencySubmissions: competencyAssessments2.length,
          competencyPhotos: competencyAssessments2.reduce((count, assessment) => count + assessment.payload.attachments.length, 0),
          reflections: reflections.length
        }
      });
    })
  }),
  fieldReadiness: router({
    practicum: router({
      list: protectedProcedure.query(({ ctx }) => listFieldPracticumEntries(ctx.user.id)),
      get: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).query(async ({ ctx, input }) => {
        const entry = await getFieldPracticumEntry(ctx.user.id, input.id);
        if (!entry) throw new TRPCError3({ code: "NOT_FOUND", message: "Practicum entry not found." });
        return entry;
      }),
      save: protectedProcedure.input(z2.object({ id: z2.number().int().positive().optional(), title: z2.string().trim().min(3).max(160), payload: fieldPracticumPayloadInput })).mutation(async ({ ctx, input }) => {
        const entry = await saveFieldPracticumEntry({ id: input.id, userId: ctx.user.id, title: input.title, payload: normaliseFieldPracticumPayload(input.payload) });
        if (!entry) throw new TRPCError3({ code: "NOT_FOUND", message: "Practicum entry not found." });
        return entry;
      }),
      delete: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
        const deleted = await deleteFieldPracticumEntry(ctx.user.id, input.id);
        if (!deleted) throw new TRPCError3({ code: "NOT_FOUND", message: "Practicum entry not found." });
        return { success: true };
      })
    }),
    capstones: router({
      list: protectedProcedure.query(({ ctx }) => listCapstoneSubmissions(ctx.user.id)),
      save: protectedProcedure.input(z2.object({ capstoneId: z2.string().min(1).max(128), payload: capstonePayloadInput })).mutation(({ ctx, input }) => saveCapstoneSubmission({ userId: ctx.user.id, capstoneId: input.capstoneId, payload: normaliseCapstonePayload(input.capstoneId, input.payload) }))
    }),
    overview: protectedProcedure.query(async ({ ctx }) => {
      const [practicums, capstones] = await Promise.all([listFieldPracticumEntries(ctx.user.id), listCapstoneSubmissions(ctx.user.id)]);
      return { practicums, capstones };
    })
  }),
  reviewShares: router({
    list: protectedProcedure.input(z2.object({ recordId: z2.number().int().positive() })).query(async ({ ctx, input }) => {
      const shares = await listFieldRecordReviewShares(ctx.user.id, input.recordId);
      if (!shares) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record not found." });
      return shares;
    }),
    create: protectedProcedure.input(z2.object({ recordId: z2.number().int().positive(), reviewerName: z2.string().trim().max(160).optional() })).mutation(async ({ ctx, input }) => {
      const share = await createFieldRecordReviewShare({ ownerUserId: ctx.user.id, ...input });
      if (!share) throw new TRPCError3({ code: "NOT_FOUND", message: "Field record not found." });
      return share;
    }),
    revoke: protectedProcedure.input(z2.object({ id: z2.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const revoked = await revokeFieldRecordReviewShare(ctx.user.id, input.id);
      if (!revoked) throw new TRPCError3({ code: "NOT_FOUND", message: "Active review share not found." });
      return { success: true };
    }),
    open: publicProcedure.input(z2.object({ shareToken: z2.string().min(24).max(64) })).query(async ({ input }) => {
      const share = await getActiveFieldRecordReviewShare(input.shareToken);
      if (!share) throw new TRPCError3({ code: "NOT_FOUND", message: "This review link is unavailable." });
      return share;
    }),
    submitReview: publicProcedure.input(z2.object({ shareToken: z2.string().min(24).max(64), reviewerName: z2.string().trim().min(2).max(160), reviewComment: z2.string().trim().min(10).max(4e3) })).mutation(async ({ input }) => {
      const submitted = await submitFieldRecordReview(input);
      if (!submitted) throw new TRPCError3({ code: "NOT_FOUND", message: "This review link is unavailable." });
      return { success: true };
    })
  }),
  reflections: router({
    list: protectedProcedure.query(({ ctx }) => listLearnerReflections(ctx.user.id)),
    save: protectedProcedure.input(z2.object({ focus: z2.string().trim().min(2).max(96), reflection: z2.string().trim().min(20).max(4e3) })).mutation(({ ctx, input }) => upsertLearnerReflection({ userId: ctx.user.id, ...input }))
  }),
  portfolio: router({
    overview: protectedProcedure.query(async ({ ctx }) => {
      const [overview, records, attempts, reflections] = await Promise.all([
        getOverviewForLearner(ctx.user.id),
        listAllFieldRecords(ctx.user.id),
        listScenarioAttempts(ctx.user.id),
        listLearnerReflections(ctx.user.id)
      ]);
      return { overview, records, attempts, reflections };
    })
  })
});

// server/_core/context.ts
async function createContext(opts) {
  let user = null;
  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    user = null;
  }
  return {
    req: opts.req,
    res: opts.res,
    user
  };
}

// server/_core/vite.ts
import express from "express";
import fs2 from "fs";
import { nanoid } from "nanoid";
import path2 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs.existsSync(logPath) || fs.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs.readFileSync(logPath, "utf-8").split("\n");
    const keptLines = [];
    let keptBytes = 0;
    const targetSize = TRIM_TARGET_BYTES;
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(`${lines[i]}
`, "utf-8");
      if (keptBytes + lineBytes > targetSize) break;
      keptLines.unshift(lines[i]);
      keptBytes += lineBytes;
    }
    fs.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs.appendFileSync(logPath, `${lines.join("\n")}
`, "utf-8");
  trimLogFile(logPath, MAX_LOG_SIZE_BYTES);
}
function vitePluginManusDebugCollector() {
  return {
    name: "manus-debug-collector",
    transformIndexHtml(html) {
      if (process.env.NODE_ENV === "production") {
        return html;
      }
      return {
        html,
        tags: [
          {
            tag: "script",
            attrs: {
              src: "/__manus__/debug-collector.js",
              defer: true
            },
            injectTo: "head"
          }
        ]
      };
    },
    configureServer(server) {
      server.middlewares.use("/__manus__/logs", (req, res, next) => {
        if (req.method !== "POST") {
          return next();
        }
        const handlePayload = (payload) => {
          if (payload.consoleLogs?.length > 0) {
            writeToLogFile("browserConsole", payload.consoleLogs);
          }
          if (payload.networkRequests?.length > 0) {
            writeToLogFile("networkRequests", payload.networkRequests);
          }
          if (payload.sessionEvents?.length > 0) {
            writeToLogFile("sessionReplay", payload.sessionEvents);
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        };
        const reqBody = req.body;
        if (reqBody && typeof reqBody === "object") {
          try {
            handlePayload(reqBody);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          body += chunk.toString();
        });
        req.on("end", () => {
          try {
            const payload = JSON.parse(body);
            handlePayload(payload);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
        });
      });
    }
  };
}
var plugins = [react(), tailwindcss(), jsxLocPlugin(), vitePluginManusRuntime(), vitePluginManusDebugCollector()];
var vite_config_default = defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1"
    ],
    fs: {
      strict: true,
      deny: ["**/.*"]
    }
  }
});

// server/_core/vite.ts
async function setupVite(app, _server) {
  const serverOptions = {
    middlewareMode: true,
    // This application runs Vite as middleware behind a managed HTTPS proxy.
    // Disable HMR's separate WebSocket client so server restarts do not surface
    // transient connection errors in the learner preview; a normal page refresh
    // still serves the current transformed application.
    hmr: false,
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    server: serverOptions,
    appType: "custom"
  });
  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path2.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs2.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app) {
  const distPath = process.env.NODE_ENV === "development" ? path2.resolve(import.meta.dirname, "../..", "dist", "public") : path2.resolve(import.meta.dirname, "public");
  if (!fs2.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.use("*", (_req, res) => {
    res.sendFile(path2.resolve(distPath, "index.html"));
  });
}

// server/_core/index.ts
function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}
async function findAvailablePort(startPort = 3e3) {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}
async function startServer() {
  const app = express2();
  const server = createServer(app);
  app.use(express2.json({ limit: "50mb" }));
  app.use(express2.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext
    })
  );
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }
  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}
startServer().catch(console.error);
