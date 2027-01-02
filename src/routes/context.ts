// @no-test-required: route registration glue exercised by API integration tests (test/*.test.ts)
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../storage/db.js';
import type { Notifier } from '../notifier/types.js';
import type {
  QuestionRepository, AttemptRepository, MemoryRepository, RecheckRepository, CheckinRepository,
  AuditRepository, IdempotencyRepository, NonceRepository, UserDeletedRepository, NotificationLogRepository,
  UserPreferenceRepository, FeynmanRepository, ExamPassRepository, ExamDrawRepository, RecheckScheduleRepository,
  SchedulerRunRepository, FeedbackRepository, UserRepository, LearningSessionRepository, UnionHistoryRepository,
  AssistJobRepository, RecheckGradeRepository, QuestionRevisionRepository, ReportSubscriptionRepository,
} from '../storage/repositories.js';
import type { UserService } from '../services/user-service.js';
import type { SessionService } from '../services/session-service.js';
import type { RecheckGradingService } from '../services/recheck-grading.js';
import type { HeuristicReviewer, LlmReviewer } from '../services/feynman-reviewer.js';
import type { QuestionService } from '../services/question-service.js';
import type { PracticeService } from '../services/practice-service.js';
import type { StatsService } from '../services/stats-service.js';
import type { RecheckService } from '../services/recheck-service.js';
import type { NotificationService } from '../services/notification-service.js';
import type { FeynmanService } from '../services/feynman-service.js';
import type { ReportService } from '../services/report-service.js';
import type { MaintenanceService } from '../services/maintenance-service.js';
import type { RevisionService } from '../services/revision-service.js';
import type { RecommendService } from '../services/recommend-service.js';
import type { FeedbackService } from '../services/feedback-service.js';
import type { Scheduler } from '../scheduler/scheduler.js';

/** All repositories, services and runtime config shared by the route modules. */
export interface AppContext {
  config: AppConfig;
  db: Db;
  notifier: Notifier;
  questions: QuestionRepository;
  attempts: AttemptRepository;
  memory: MemoryRepository;
  rechecks: RecheckRepository;
  checkins: CheckinRepository;
  audit: AuditRepository;
  idempotency: IdempotencyRepository;
  nonces: NonceRepository;
  deleted: UserDeletedRepository;
  notificationLog: NotificationLogRepository;
  preferences: UserPreferenceRepository;
  feynmanRepo: FeynmanRepository;
  examPasses: ExamPassRepository;
  draws: ExamDrawRepository;
  schedules: RecheckScheduleRepository;
  schedulerRuns: SchedulerRunRepository;
  feedbackRepo: FeedbackRepository;
  userRepo: UserRepository;
  unionHistory: UnionHistoryRepository;
  assistJobs: AssistJobRepository;
  recheckGrades: RecheckGradeRepository;
  revisionRepo: QuestionRevisionRepository;
  subscriptionRepo: ReportSubscriptionRepository;
  sessionRepo: LearningSessionRepository;
  userService: UserService;
  sessionService: SessionService;
  recheckGrading: RecheckGradingService;
  feynmanReviewer: HeuristicReviewer | LlmReviewer;
  questionService: QuestionService;
  practiceService: PracticeService;
  statsService: StatsService;
  recheckService: RecheckService;
  notifications: NotificationService;
  feynmanService: FeynmanService;
  reportService: ReportService;
  maintenanceService: MaintenanceService;
  revisionService: RevisionService;
  recommendService: RecommendService;
  feedbackService: FeedbackService;
  scheduler: Scheduler;
  metrics: { requests: number; errors: number };
}

export type CtxHandler = (
  ctx: AppContext,
  request: FastifyRequest,
  reply: FastifyReply,
) => unknown;

/** Bind the shared AppContext to a top-level route handler. */
export function withCtx(ctx: AppContext, handler: CtxHandler): (request: FastifyRequest, reply: FastifyReply) => unknown {
  return (request, reply) => handler(ctx, request, reply);
}

/** Parse & bound limit/offset query values; returns null when invalid. */
export function parseListWindow(
  q: { limit?: string; offset?: string },
  defaultLimit: number,
  maxLimit: number,
): { limit: number; offset: number } | null {
  const limit = q.limit === undefined ? defaultLimit : Number(q.limit);
  const offset = q.offset === undefined ? 0 : Number(q.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit || !Number.isInteger(offset) || offset < 0) return null;
  return { limit, offset };
}
