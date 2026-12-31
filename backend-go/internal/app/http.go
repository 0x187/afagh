package app

import (
	"fmt"
	"net/http"
	"net/url"
	"time"

	"backend-go/internal/edge"
	"backend-go/internal/edu"
	"backend-go/internal/httpapi"
	"backend-go/internal/lmsapi"
	"backend-go/internal/logger"
	"backend-go/internal/onlineexam"
	"backend-go/internal/opencourses"
	"backend-go/internal/payment"
	"backend-go/internal/publicverify"
	"backend-go/internal/virtualclass"
)

// buildHTTP registers every /api/v2 route on the gin engine.
//
// Registration order matches the original wiring exactly; gin panics on
// conflicting routes, so do not reorder entries here without checking.
func (a *App) buildHTTP() {
	g := a.gin.Group("")

	healthAPI := &httpapi.Health{
		DB:         a.DB,
		RedisURL:   a.Cfg.RedisURL,
		S3Endpoint: a.Cfg.S3Endpoint, S3Bucket: a.Cfg.S3Bucket,
		S3AccessKey: a.Cfg.S3AccessKey, S3SecretKey: a.Cfg.S3SecretKey,
		Version: a.Cfg.Version,
	}
	a.gin.GET("/health", healthAPI.HealthGET)

	// ── Phase 1: auth, session, scope ──
	(&httpapi.SessionAPI{Store: a.store}).Register(g)
	authAPI := &httpapi.AuthAPI{Svc: a.authSvc}
	authAPI.Register(g)
	// Wave A gaps: forgot-password
	authAPI.RegisterForgotPassword(g)
	(&httpapi.SessionLockAPI{
		Store: a.store, Locks: a.locks, Limiter: a.limiter, Verifier: a.authSvc,
	}).Register(g)
	(&httpapi.StepUpAPI{
		Store: a.store, Signer: a.signer, Verifier: a.authSvc, Limiter: a.limiter,
		Secure: a.production,
	}).Register(g)
	(&httpapi.ScopeAPI{Store: a.store, Svc: a.scopeSvc, Production: a.production}).Register(g)

	// ── Phase 3: student portal ──
	studentAPI := &httpapi.StudentAPI{Svc: a.studentSvc, Store: a.store, Settings: a.settings}
	studentAPI.Register(g)
	studentAPI.RegisterStudentRequests(g)
	studentAPI.RegisterEnrollRoutes(g, a.enrollSvc)

	// ── Phase 4/5: professor + group manager ──
	(&httpapi.ProfessorAPI{Svc: a.professorSvc, Store: a.store}).Register(g)
	(&httpapi.GroupManagerAPI{Svc: a.gmSvc, Store: a.store}).Register(g)

	// ── Phase 6+: admin core and satellites ──
	a.adminAPI.Register(g)
	a.adminAPI.RegisterBrandingShowcase(g)
	a.adminAPI.RegisterExamScheduling(g)
	a.adminAPI.RegisterCurriculumEdit(g)
	a.adminAPI.RegisterFiltersDashboards(g)
	a.adminAPI.RegisterOptions(g)
	a.adminAPI.RegisterModule6(g)
	a.adminAPI.RegisterSmallPages(g)
	a.adminAPI.RegisterStudentsDossier(g)
	a.adminAPI.RegisterSanjeshDrilldown(g)
	// Wave A gaps: sanjesh entry (list/upload/delete)
	a.adminAPI.RegisterSanjeshEntry(g)
	// Wave A gaps: professor/student virtual classes + recordings
	(&httpapi.VirtualClassesAPI{
		Prof: a.professorSvc, Store: a.store,
		Recordings: &virtualclass.Service{Pool: a.DB.Pool},
	}).Register(g)
	httpapi.NewReportsBuilderAPI(a.DB.Pool, a.store, a.scopeSvc).Register(g)
	(&httpapi.CodesAPI{Svc: a.admin, Store: a.store}).Register(g)
	(&httpapi.MigrationAdminAPI{Admin: a.adminAPI}).Register(g)
	(&httpapi.MigrationAdminAPI{Admin: a.adminAPI}).RegisterMigrationEngine(g)
	(&httpapi.SmallAdminAPI{Admin: a.adminAPI}).Register(g)
	(&httpapi.RegulationsAPI{Svc: a.admin, Store: a.store}).Register(g)
	(&httpapi.EduExpertAPI{Svc: a.admin, Store: a.store}).Register(g)
	(&httpapi.SchedulingSuiteAPI{Admin: a.adminAPI}).Register(g)
	(&httpapi.LastPagesAPI{Admin: a.adminAPI}).Register(g)
	(&httpapi.ExamHandoverPublicAPI{Admin: a.adminAPI}).Register(g)
	backupAPI := &httpapi.BackupAPI{Svc: a.backupSvc, Store: a.store}
	backupAPI.Register(g)
	backupAPI.RegisterRestore(g)

	// ── Phase 7: payroll ──
	(&httpapi.PayrollAPI{
		Engine: a.payrollEngine, Approvals: a.payrollApprovals, Store: a.store,
		Pool: a.DB.Pool, Scope: a.scopeSvc, Admin: a.admin,
	}).Register(g)

	// ── Phase 8/10: workflow, crons, messengers, public pages ──
	(&httpapi.WorkflowAPI{Engine: a.workflowEngine, Store: a.store, Admin: a.admin}).Register(g)
	(&httpapi.CronAPI{Engine: a.cronEngine, Limiter: a.limiter}).Register(g)
	(&httpapi.CronExtraAPI{Engine: a.cronEngine, Limiter: a.limiter}).Register(g)
	(&httpapi.MessengerAPI{Store: a.store, Svc: a.messagingSvc, Limiter: a.limiter}).Register(g)
	// Cluster A parity: Telegram webhook (legacy /api/telegram/webhook path)
	// + client-error/perf telemetry endpoints.
	(&httpapi.TelegramWebhookAPI{
		Store: a.store, Svc: a.messagingSvc, Settings: a.settings, Limiter: a.limiter,
	}).Register(g)
	(&httpapi.TelemetryAPI{}).Register(g)
	(&httpapi.OpsParityAPI{}).RegisterOpsParity(g)
	(&httpapi.PublicAPI{
		Pool: a.DB.Pool, Settings: a.settings,
		Verify:  &publicverify.Service{Student: a.studentSvc, Signer: a.signer, Pool: a.DB.Pool},
		Open:    &opencourses.Service{Pool: a.DB.Pool},
		Limiter: a.limiter,
	}).Register(g)
	// ── cutover module: staff national-code import (ADMIN) ──
	a.adminAPI.RegisterCutoverAdmin(g)
	// ── cutover module: gov SSO + online payment ──
	(&httpapi.CutoverAPI{
		Auth: a.authSvc, Store: a.store,
		Payment: payment.New(a.DB.Pool, a.settings, a.tuitionEngine),
	}).Register(g)

	// ── Wave E: thesis/education + remaining pages (edu module) ──
	(&httpapi.EduAPI{Svc: edu.New(a.DB.Pool, a.scopeSvc), Store: a.store, Admin: a.admin, Archive: a.archiveStore}).Register(g)

	publicExtraAPI := &httpapi.PublicExtraAPI{
		Pool: a.DB.Pool, Store: a.store,
		Settings: a.settings, Limiter: a.limiter, Signer: a.signer,
	}
	publicExtraAPI.Register(g)
	// Wave A gaps: /id scanner lookup + track-request
	publicExtraAPI.RegisterIDScanner(g)
	publicExtraAPI.RegisterTrackRequest(g)

	// ── Online exams / proctoring (wave B port) ──
	onlineExamAPI := &httpapi.OnlineExamAPI{
		Svc:      onlineexam.New(a.DB.Pool, a.scopeSvc, a.settings, a.archiveStore),
		Store:    a.store,
		Settings: a.settings,
		Limiter:  a.limiter,
	}
	onlineExamAPI.Register(g)
	onlineExamAPI.RegisterQuestionMedia(g)
	// ── Wave D communications: applicant portal, announcements, message
	// center, polls, org posts, term windows, supervisor reviews, welfare,
	// document requests, request policies, notification prefs ──
	(&httpapi.CommsAPI{AdminAPI: a.adminAPI, Limiter: a.limiter, Production: a.production}).RegisterComms(g)
	// ── Wave 4 settings consumers: LMS/Moodle pull API + integration admin ──
	(&httpapi.LmsAPI{Svc: &lmsapi.Service{Pool: a.DB.Pool, Settings: a.settings}}).Register(g)
	a.adminAPI.RegisterIntegrationsCons2(g)
}

// buildServer wraps the gin engine in the routing edge and creates the
// root http.Server.
func (a *App) buildServer() error {
	var spaHandler http.Handler
	if a.Cfg.SpaUpstream != "" {
		u, err := url.Parse(a.Cfg.SpaUpstream)
		if err != nil {
			logger.For("app").Error("spa_upstream_invalid", logger.Fields{"error": err.Error()})
			return fmt.Errorf("parse spa upstream: %w", err)
		}
		spaHandler = newHostPreservingProxy(u)
	}
	root := edge.Root(a.Cfg.OwnedPrefixes, a.gin, spaHandler, a.Cfg.SpaDist, a.Cfg.AllowedExtraOrigins)
	if a.Cfg.UploadsDist != "" {
		root = withUploads(root, a.Cfg.UploadsDist)
	}
	a.Server = &http.Server{
		Addr:              ":" + a.Cfg.Port,
		Handler:           root,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	return nil
}
