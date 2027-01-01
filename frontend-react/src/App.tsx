import { Route, Routes } from 'react-router-dom';
import { lazy, Suspense, type ComponentType } from 'react';

// Route pages are code-split: every page below is a separate chunk that
// loads on first navigation. Shell and landing stay in the entry chunk.
function lazyNamed(load: () => Promise<Record<string, unknown>>, name: string) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType }));
}

const StudentSchedulePage = lazyNamed(() => import('@/routes/student/SchedulePage'), 'StudentSchedulePage');
// ── Online exams / proctoring (wave B port) ──
const OnlineExamsListPage = lazyNamed(() => import('@/routes/admin/online-exams/ExamsListPage'), 'OnlineExamsListPage');
const OnlineExamBuilderPage = lazyNamed(() => import('@/routes/admin/online-exams/ExamBuilderPage'), 'OnlineExamBuilderPage');
const OnlineExamGradingPage = lazyNamed(() => import('@/routes/admin/online-exams/GradingPage'), 'OnlineExamGradingPage');
const OnlineExamMonitorPage = lazyNamed(() => import('@/routes/admin/online-exams/MonitorPage'), 'OnlineExamMonitorPage');
const OnlineExamReportsPage = lazyNamed(() => import('@/routes/admin/online-exams/ReportPages'), 'OnlineExamReportsPage');
const OnlineExamReportPage = lazyNamed(() => import('@/routes/admin/online-exams/ReportPages'), 'OnlineExamReportPage');
const QuestionBankPage = lazyNamed(() => import('@/routes/admin/online-exams/QuestionBankPage'), 'QuestionBankPage');
const ExamReviewsPage = lazyNamed(() => import('@/routes/admin/online-exams/ExamReviewsPages'), 'ExamReviewsPage');
const ExamReviewDetailPage = lazyNamed(() => import('@/routes/admin/online-exams/ExamReviewsPages'), 'ExamReviewDetailPage');
const StudentOnlineExamsPage = lazyNamed(() => import('@/routes/student/online-exams/StudentExamsPage'), 'StudentOnlineExamsPage');
const ExamCheckPage = lazyNamed(() => import('@/routes/student/online-exams/ExamCheckPage'), 'ExamCheckPage');
const AttemptRunnerPage = lazyNamed(() => import('@/routes/student/online-exams/AttemptRunnerPage'), 'AttemptRunnerPage');

const VirtualClassesAdminPage = lazyNamed(() => import('@/routes/admin/VirtualClassesAdminPage'), 'VirtualClassesAdminPage');
const GradeObjectionsPage = lazyNamed(() => import('@/routes/admin/GradeObjectionsPage'), 'GradeObjectionsPage');
const ExpertScopesPage = lazyNamed(() => import('@/routes/admin/ExpertScopesPage'), 'ExpertScopesPage');
const PermissionsPage = lazyNamed(() => import('@/routes/admin/PermissionsPage'), 'PermissionsPage');
const UniversitiesPage = lazyNamed(() => import('@/routes/admin/UniversitiesPage'), 'UniversitiesPage');
const SamaSyncPage = lazyNamed(() => import('@/routes/admin/SamaSyncPage'), 'SamaSyncPage');
const AdminReportsBuilderPage = lazyNamed(() => import('@/routes/admin/ReportsBuilderPage'), 'AdminReportsBuilderPage');
const AdminReportsSavedPage = lazyNamed(() => import('@/routes/admin/ReportsSavedPage'), 'AdminReportsSavedPage');
const AdminBackupPage = lazyNamed(() => import('@/routes/admin/BackupPage'), 'AdminBackupPage');
// Wave A gaps: sanjesh entry page
const SanjeshFilesPage = lazyNamed(() => import('@/routes/admin/sanjesh/FilesPage'), 'SanjeshFilesPage');
const SanjeshTemplatesPage = lazyNamed(() => import('@/routes/admin/sanjesh/TemplatesPage'), 'SanjeshTemplatesPage');
const SanjeshTemplateDetailPage = lazyNamed(() => import('@/routes/admin/sanjesh/TemplateDetailPage'), 'SanjeshTemplateDetailPage');
const SanjeshFieldsPage = lazyNamed(() => import('@/routes/admin/sanjesh/FieldsPage'), 'SanjeshFieldsPage');
const SanjeshValuesPage = lazyNamed(() => import('@/routes/admin/sanjesh/ValuesPage'), 'SanjeshValuesPage');
const SanjeshRowsPage = lazyNamed(() => import('@/routes/admin/sanjesh/RowsPage'), 'SanjeshRowsPage');
const SanjeshRowDetailPage = lazyNamed(() => import('@/routes/admin/sanjesh/RowDetailPage'), 'SanjeshRowDetailPage');
const SanjeshMatchedPage = lazyNamed(() => import('@/routes/admin/sanjesh/MatchedPage'), 'SanjeshMatchedPage');
const SanjeshEnrolledPage = lazyNamed(() => import('@/routes/admin/sanjesh/EnrolledPage'), 'SanjeshEnrolledPage');
const AdminTermsPage = lazyNamed(() => import('@/routes/admin/TermsPage'), 'TermsPage');
const AdminGradesAuditPage = lazyNamed(() => import('@/routes/admin/GradesAuditPage'), 'GradesAuditPage');
const AdminSahamSettingsPage = lazyNamed(() => import('@/routes/admin/SahamSettingsPage'), 'AdminSahamSettingsPage');
const AdminCompliancePolicyPage = lazyNamed(() => import('@/routes/admin/CompliancePolicyPage'), 'AdminCompliancePolicyPage');
const AdminFinanceStudentDetailPage = lazyNamed(() => import('@/routes/admin/FinanceStudentDetailPage'), 'AdminFinanceStudentDetailPage');
const StudentDashboardPage = lazyNamed(() => import('@/routes/student/DashboardPage'), 'StudentDashboardPage');
const StudentTranscriptPage = lazyNamed(() => import('@/routes/student/TranscriptPage'), 'StudentTranscriptPage');
const StudentExamCardPage = lazyNamed(() => import('@/routes/student/ExamCardPage'), 'StudentExamCardPage');
const StudentEnrollPage = lazyNamed(() => import('@/routes/student/EnrollPage'), 'StudentEnrollPage');
const StudentEnrollConfirmPage = lazyNamed(() => import('@/routes/student/EnrollConfirmPage'), 'StudentEnrollConfirmPage');
const StudentVirtualClassesPage = lazyNamed(() => import('@/routes/student/VirtualClassesPage'), 'StudentVirtualClassesPage');
const StudentDocumentsPage = lazyNamed(() => import('@/routes/student/DocumentsPage'), 'StudentDocumentsPage');
const StudentLessonPlanPage = lazyNamed(() => import('@/routes/student/LessonPlanPage'), 'StudentLessonPlanPage');
const StudentRequestsPage = lazyNamed(() => import('@/routes/student/RequestsPage'), 'StudentRequestsPage');
const StudentFinancePage = lazyNamed(() => import('@/routes/student/FinancePage'), 'StudentFinancePage');
const StudentFinanceTranscriptPage = lazyNamed(() => import('@/routes/student/FinancePage'), 'StudentFinanceTranscriptPage'); // Wave C finance
const StudentChartPage = lazyNamed(() => import('@/routes/student/ChartPage'), 'StudentChartPage');
const StudentGraduationPage = lazyNamed(() => import('@/routes/student/GraduationPage'), 'StudentGraduationPage');
const StudentThesisPage = lazyNamed(() => import('@/routes/student/ThesisPage'), 'StudentThesisPage');
const ProfessorDashboardPage = lazyNamed(() => import('@/routes/professor/DashboardPage'), 'ProfessorDashboardPage');
const ProfessorSchedulePage = lazyNamed(() => import('@/routes/professor/SchedulePage'), 'ProfessorSchedulePage');
const ProfessorContractPage = lazyNamed(() => import('@/routes/professor/ContractPage'), 'ProfessorContractPage');
const ProfessorDocumentsPage = lazyNamed(() => import('@/routes/professor/DocumentsPage'), 'ProfessorDocumentsPage');
const ProfessorBroadcastPage = lazyNamed(() => import('@/routes/professor/BroadcastPage'), 'ProfessorBroadcastPage');
const ProfessorAvailabilityPage = lazyNamed(() => import('@/routes/professor/AvailabilityPage'), 'ProfessorAvailabilityPage');
const ProfessorAttendancePage = lazyNamed(() => import('@/routes/professor/AttendancePage'), 'ProfessorAttendancePage');
const ProfessorGradesPage = lazyNamed(() => import('@/routes/professor/GradesPage'), 'ProfessorGradesPage');
const ProfessorEvaluationPage = lazyNamed(() => import('@/routes/professor/EvaluationPage'), 'ProfessorEvaluationPage');
const ProfessorPerformancePage = lazyNamed(() => import('@/routes/professor/PerformancePage'), 'ProfessorPerformancePage');
const ProfessorLessonPlanPage = lazyNamed(() => import('@/routes/professor/LessonPlanPage'), 'ProfessorLessonPlanPage');
const ProfessorPayrollPage = lazyNamed(() => import('@/routes/professor/PayrollPage'), 'ProfessorPayrollPage');
const ProfessorOnlineExamsHubPage = lazyNamed(() => import('@/routes/professor/OnlineExamsHubPage'), 'ProfessorOnlineExamsHubPage');
// Wave A gaps: professor/student virtual classes + recordings
const ProfessorVirtualClassesPage = lazyNamed(() => import('@/routes/professor/VirtualClassesPage'), 'ProfessorVirtualClassesPage');
const ProfessorVirtualRecordingsPage = lazyNamed(() => import('@/routes/professor/VirtualRecordingsPage'), 'ProfessorVirtualRecordingsPage');
const StudentVirtualRecordingsPage = lazyNamed(() => import('@/routes/student/VirtualRecordingsPage'), 'StudentVirtualRecordingsPage');
const GmCoursesPage = lazyNamed(() => import('@/routes/groupmanager/CoursesPage'), 'GmCoursesPage');
const GmOfferingsPage = lazyNamed(() => import('@/routes/groupmanager/OfferingsPage'), 'GmOfferingsPage');
const GmClassroomsPage = lazyNamed(() => import('@/routes/groupmanager/ClassroomsPage'), 'GmClassroomsPage');
const GmGrantsPage = lazyNamed(() => import('@/routes/groupmanager/GrantsPage'), 'GmGrantsPage');
const GmCompensatoryPage = lazyNamed(() => import('@/routes/groupmanager/CompensatoryPage'), 'GmCompensatoryPage');
const GmBypassPage = lazyNamed(() => import('@/routes/groupmanager/BypassPage'), 'GmBypassPage');
const GmEquivalencePage = lazyNamed(() => import('@/routes/groupmanager/EquivalencePage'), 'GmEquivalencePage');
const GmNoDeptPage = lazyNamed(() => import('@/routes/groupmanager/NoDeptPage'), 'GmNoDeptPage');
// Wave A gaps: group-manager scheduling
const GmSchedulingPage = lazyNamed(() => import('@/routes/groupmanager/SchedulingPage'), 'GmSchedulingPage');
const AdminDashboardPage = lazyNamed(() => import('@/routes/admin/DashboardPage'), 'AdminDashboardPage');
const AdminStudentsPage = lazyNamed(() => import('@/routes/admin/students/StudentsManagerPage'), 'StudentsManagerPage');
const AdminDepartmentsPage = lazyNamed(() => import('@/routes/admin/DepartmentsPage'), 'AdminDepartmentsPage');
const AdminCodesPage = lazyNamed(() => import('@/routes/admin/CodesPage'), 'AdminCodesPage');
const AdminMigrationPage = lazyNamed(() => import('@/routes/admin/MigrationSahamSaminPages'), 'AdminMigrationPage');
const AdminSahamPage = lazyNamed(() => import('@/routes/admin/MigrationSahamSaminPages'), 'AdminSahamPage');
const AdminSaminPage = lazyNamed(() => import('@/routes/admin/MigrationSahamSaminPages'), 'AdminSaminPage');
const AdminCodeHubPage = lazyNamed(() => import('@/routes/admin/SmallAdminPages'), 'AdminCodeHubPage');
const AdminStudentFinancePage = lazyNamed(() => import('@/routes/admin/SmallAdminPages'), 'AdminStudentFinancePage');
const AdminLoginShowcasePage = lazyNamed(() => import('@/routes/admin/BrandingShowcasePage'), 'BrandingShowcasePage');
const AdminDoorSignPage = lazyNamed(() => import('@/routes/admin/door_sign-page'), 'DoorSignPage');
const AdminRegulationsPage = lazyNamed(() => import('@/routes/admin/SchedulingSuitePages'), 'AdminRegulationsPage');
const AdminEduExpertAssignPage = lazyNamed(() => import('@/routes/admin/SchedulingSuitePages'), 'AdminEduExpertAssignPage');
const AdminSchedulingPage = lazyNamed(() => import('@/routes/admin/SchedulingSuitePages'), 'AdminSchedulingPage');
const AdminBroadcastPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminBroadcastPage');
const AdminBypassPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminBypassPage');
const AdminClassSessionsPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminClassSessionsPage');
const AdminExamHandoverPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminExamHandoverPage');
const AdminOfferingEditorPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminOfferingEditorPage');
const AdminScheduleConflictsPage = lazyNamed(() => import('@/routes/admin/LastAdminPages'), 'AdminScheduleConflictsPage');
const ExamHandoverPage = lazyNamed(() => import('@/routes/admin/PayrollSimulatorAndHandover'), 'ExamHandoverPage');
const PayrollSimulatorPage = lazyNamed(() => import('@/routes/admin/PayrollSimulatorAndHandover'), 'PayrollSimulatorPage');
const AdminStaffPage = lazyNamed(() => import('@/routes/admin/StaffPage'), 'AdminStaffPage');
const AdminOfferingsPage = lazyNamed(() => import('@/routes/admin/OfferingsPage'), 'AdminOfferingsPage');
const AdminEvaluationsPage = lazyNamed(() => import('@/routes/admin/EvaluationsPage'), 'AdminEvaluationsPage');
const AdminWeeklyBoardPage = lazyNamed(() => import('@/routes/admin/WeeklyBoardPage'), 'AdminWeeklyBoardPage');
const AdminSettingsPage = lazyNamed(() => import('@/routes/admin/SettingsPage'), 'AdminSettingsPage');
const AdminExamsPage = lazyNamed(() => import('@/routes/admin/ExamsPage'), 'AdminExamsPage');
const AdminManualAttendancePage = lazyNamed(() => import('@/routes/admin/AttendancePages'), 'AdminManualAttendancePage');
const AdminAttendanceControlPage = lazyNamed(() => import('@/routes/admin/AttendancePages'), 'AdminAttendanceControlPage');
const AdminFinancePage = lazyNamed(() => import('@/routes/admin/FinancePages'), 'AdminFinancePage');
const AdminStudentFinanceRoute = lazyNamed(() => import('@/routes/admin/FinancePages'), 'AdminStudentFinanceRoute');
const AdminCourseFinancePage = lazyNamed(() => import('@/routes/admin/FinancePages'), 'AdminCourseFinancePage');
const AdminFinanceReportsPage = lazyNamed(() => import('@/routes/admin/FinanceReportsPage'), 'AdminFinanceReportsPage');
const AdminStudentStatementPage = lazyNamed(() => import('@/routes/admin/StudentStatementPage'), 'AdminStudentStatementPage');
const AdminPayrollPage = lazyNamed(() => import('@/routes/admin/PayrollPage'), 'AdminPayrollPage');
const AdminFinanceRulesPage = lazyNamed(() => import('@/routes/admin/FinanceRulesPage'), 'AdminFinanceRulesPage');
const AdminPosPage = lazyNamed(() => import('@/routes/admin/PosPage'), 'AdminPosPage');
// ── Wave C finance/accounting pages ──
const AdminAccountingPage = lazyNamed(() => import('@/routes/admin/AccountingPage'), 'AdminAccountingPage');
const AdminFinanceBaseDataPage = lazyNamed(() => import('@/routes/admin/FinanceBaseDataPage'), 'AdminFinanceBaseDataPage');
const AdminFinancePaymentsPage = lazyNamed(() => import('@/routes/admin/FinancePaymentsPages'), 'AdminFinancePaymentsPage');
const AdminFinanceReconciliationPage = lazyNamed(() => import('@/routes/admin/FinancePaymentsPages'), 'AdminFinanceReconciliationPage');
const AdminFinanceCourseTuitionPage = lazyNamed(() => import('@/routes/admin/FinancePaymentsPages'), 'AdminFinanceCourseTuitionPage');
const AdminFinanceDeskPage = lazyNamed(() => import('@/routes/admin/FinanceDeskPage'), 'AdminFinanceDeskPage');
const AdminFacultyFinancialPage = lazyNamed(() => import('@/routes/admin/FinanceReportsWaveCPages'), 'AdminFacultyFinancialPage');
const AdminSemesterFinancialPage = lazyNamed(() => import('@/routes/admin/FinanceReportsWaveCPages'), 'AdminSemesterFinancialPage');
const AdminFinanceOpsHealthPage = lazyNamed(() => import('@/routes/admin/FinanceReportsWaveCPages'), 'AdminFinanceOpsHealthPage');
const AdminWorkflowsPage = lazyNamed(() => import('@/routes/admin/WorkflowsPage'), 'AdminWorkflowsPage');
const AdminArchivePage = lazyNamed(() => import('@/routes/admin/ArchivePage'), 'AdminArchivePage');
const PayrollCoveragePage = lazyNamed(() => import('@/routes/admin/PayrollExtraPages'), 'PayrollCoveragePage');
const PayrollRolesPage = lazyNamed(() => import('@/routes/admin/PayrollExtraPages'), 'PayrollRolesPage');
const TeachingRolesPage = lazyNamed(() => import('@/routes/admin/PayrollExtraPages'), 'TeachingRolesPage');
const PayrollDecreesPage = lazyNamed(() => import('@/routes/admin/PayrollDecreesPage'), 'PayrollDecreesPage');
const PayrollRegsObjectionsPage = lazyNamed(() => import('@/routes/admin/PayrollRegsObjectionsPage'), 'PayrollRegsObjectionsPage');
const PayrollOperationsPage = lazyNamed(() => import('@/routes/admin/PayrollOperationsPage'), 'PayrollOperationsPage');
const AdminFinanceAdvancedPage = lazyNamed(() => import('@/routes/admin/FinanceAdvancedPage'), 'AdminFinanceAdvancedPage');
const AdminWelfarePage = lazyNamed(() => import('@/routes/admin/FinanceWelfarePage'), 'AdminWelfarePage');
const AdminDisciplinePage = lazyNamed(() => import('@/routes/admin/DisciplinePage'), 'AdminDisciplinePage');
const AdminCouncilPage = lazyNamed(() => import('@/routes/admin/CouncilPage'), 'AdminCouncilPage');
const AdminWarningsPage = lazyNamed(() => import('@/routes/admin/WarningsPage'), 'AdminWarningsPage');
const AdminGraduationPage = lazyNamed(() => import('@/routes/admin/GraduationPage'), 'AdminGraduationPage');
const AdminStudentCardsPage = lazyNamed(() => import('@/routes/admin/StudentCardsPage'), 'AdminStudentCardsPage');
const StudentCardPrintPage = lazyNamed(() => import('@/routes/admin/StudentCardPrintPage'), 'StudentCardPrintPage');
const AdminDormPage = lazyNamed(() => import('@/routes/admin/DormPage'), 'AdminDormPage');
const AdminAdmissionsPage = lazyNamed(() => import('@/routes/admin/AdmissionsPage'), 'AdminAdmissionsPage');
const AdminEnrollmentApprovalsPage = lazyNamed(() => import('@/routes/admin/EnrollmentApprovalsPage'), 'AdminEnrollmentApprovalsPage');
const AdminEnrollmentConfirmationPage = lazyNamed(() => import('@/routes/admin/EnrollmentConfirmationPage'), 'AdminEnrollmentConfirmationPage');
const AdminCourseMergePage = lazyNamed(() => import('@/routes/admin/CourseMergePage'), 'AdminCourseMergePage');
const AdminEquivalenceClustersPage = lazyNamed(() => import('@/routes/admin/EquivalenceClustersPage'), 'AdminEquivalenceClustersPage');
const AdminManualEnrollPage = lazyNamed(() => import('@/routes/admin/ManualEnrollPage'), 'AdminManualEnrollPage');
const AdminGroupTransferPage = lazyNamed(() => import('@/routes/admin/GroupTransferPage'), 'AdminGroupTransferPage');
const AdminTuitionRulesPage = lazyNamed(() => import('@/routes/admin/TuitionRulesPage'), 'AdminTuitionRulesPage');
const AdminTuitionTariffPage = lazyNamed(() => import('@/routes/admin/TuitionTariffPage'), 'AdminTuitionTariffPage');
const AdminDefenseSchedulingPage = lazyNamed(() => import('@/routes/admin/DefenseSchedulingPage'), 'AdminDefenseSchedulingPage');
const AdminShortCoursesPage = lazyNamed(() => import('@/routes/admin/ShortCoursesPage'), 'AdminShortCoursesPage');
const AdminLessonPlansPage = lazyNamed(() => import('@/routes/admin/LessonPlansPage'), 'AdminLessonPlansPage');
const AdminRegulationCheckPage = lazyNamed(() => import('@/routes/admin/RegulationCheckPage'), 'AdminRegulationCheckPage');
const AdminGradeCodesPage = lazyNamed(() => import('@/routes/admin/GradeCodesPage'), 'AdminGradeCodesPage');
const AdminBiPage = lazyNamed(() => import('@/routes/admin/BiPage'), 'AdminBiPage');
const AdminSanjeshImportPage = lazyNamed(() => import('@/routes/admin/SanjeshImportPage'), 'AdminSanjeshImportPage');
const AdminEduReportsPage = lazyNamed(() => import('@/routes/admin/EduReportsPage'), 'AdminEduReportsPage');
const AdminCategoryPage = lazyNamed(() => import('@/routes/admin/CategoryPage'), 'AdminCategoryPage');
const AdminCurriculumPage = lazyNamed(() => import('@/routes/admin/CurriculumPage'), 'AdminCurriculumPage');
const AdminTemplatesPage = lazyNamed(() => import('@/routes/admin/TemplatesPage'), 'AdminTemplatesPage');
const NotFound = lazyNamed(() => import('@/routes/NotFound'), 'NotFound');
const ExamTicketPage = lazyNamed(() => import('@/routes/public/PublicVerifyPages'), 'ExamTicketPage');
const VerifyEnrollmentPage = lazyNamed(() => import('@/routes/public/PublicVerifyPages'), 'VerifyEnrollmentPage');
const VerifyFinancePage = lazyNamed(() => import('@/routes/public/PublicVerifyPages'), 'VerifyFinancePage');
const VerifyTranscriptPage = lazyNamed(() => import('@/routes/public/PublicVerifyPages'), 'VerifyTranscriptPage');
const StudentIdCardPage = lazyNamed(() => import('@/routes/public/PublicExtraPages'), 'StudentIdCardPage');
// Wave A gaps: /id scanner entry
const IdScannerPage = lazyNamed(() => import('@/routes/public/IdScannerPage'), 'IdScannerPage');
// Wave A gaps: track-request + verify landings
const TrackRequestPage = lazyNamed(() => import('@/routes/public/TrackRequestPage'), 'TrackRequestPage');
const VerifyToUnifiedPage = lazyNamed(() => import('@/routes/public/VerifyRedirects'), 'VerifyToUnifiedPage');
// Wave A gaps: forgot-password
const ForgotPasswordPage = lazyNamed(() => import('@/routes/public/ForgotPasswordPage'), 'ForgotPasswordPage');
// Wave A gaps: deep help routes
const HelpRolePage = lazyNamed(() => import('@/routes/public/help/HelpPages'), 'HelpRolePage');
const HelpTopicPage = lazyNamed(() => import('@/routes/public/help/HelpPages'), 'HelpTopicPage');
const HelpPrintPage = lazyNamed(() => import('@/routes/public/help/HelpPages'), 'HelpPrintPage');
const VerifyCertificatePage = lazyNamed(() => import('@/routes/public/PublicExtraPages'), 'VerifyCertificatePage');
const VerifyDegreePage = lazyNamed(() => import('@/routes/public/PublicExtraPages'), 'VerifyDegreePage');
const OpenCoursesPage = lazyNamed(() => import('@/routes/public/OpenCoursesPage'), 'OpenCoursesPage');
const MessengerPage = lazyNamed(() => import('@/routes/public/MessengerPage'), 'MessengerPage');
const VerifyCodePage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'VerifyCodePage');
const VerifySearchPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'VerifySearchPage');
const VerifyDocumentPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'VerifyDocumentPage');
const VerifyDegreeSearchPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'VerifyDegreeSearchPage');
const HelpPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'HelpPage');
const ManualPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'ManualPage');
const AlumniPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'AlumniPage');
const ProctorPage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'ProctorPage');
const PublicProfilePage = lazyNamed(() => import('@/routes/public/PublicRestPages'), 'PublicProfilePage');


// ── Wave D communications (applicant portal + comms) ──
const ApplicantPortalPage = lazyNamed(() => import('@/routes/applicant/ApplicantPages'), 'ApplicantPortalPage');
const ApplicantReceiptPage = lazyNamed(() => import('@/routes/applicant/ApplicantPages'), 'ApplicantReceiptPage');
const ApplicantPrintFormsPage = lazyNamed(() => import('@/routes/applicant/ApplicantPages'), 'ApplicantPrintFormsPage');
const AdminAnnouncementsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminAnnouncementsPage');
const AdminMessagesPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminMessagesPage');
const AdminPollsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminPollsPage');
const AdminOrgPostsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminOrgPostsPage');
const AdminTermWindowsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminTermWindowsPage');
const AdminSupervisorReviewsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminSupervisorReviewsPage');
const AdminWelfareRequestsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminWelfareRequestsPage');
const AdminApplicantsPage = lazyNamed(() => import('@/routes/admin/CommsAdminPages'), 'AdminApplicantsPage');
const StudentMessagesPage = lazyNamed(() => import('@/routes/comms/UserCommsPages'), 'StudentMessagesPage');
const ProfessorMessagesPage = lazyNamed(() => import('@/routes/comms/UserCommsPages'), 'ProfessorMessagesPage');
const PollsVotePage = lazyNamed(() => import('@/routes/comms/UserCommsPages'), 'PollsVotePage');
const ProfessorPollsPage = lazyNamed(() => import('@/routes/comms/UserCommsPages'), 'ProfessorPollsPage');
const StudentWelfarePage = lazyNamed(() => import('@/routes/comms/UserCommsPages'), 'StudentWelfarePage');
// Wave E (edu): thesis quotas/supervision pages
const AdminThesisQuotasPage = lazyNamed(() => import('@/routes/admin/ThesisQuotasPage'), 'AdminThesisQuotasPage');
const StudentThesisSupervisorPage = lazyNamed(() => import('@/routes/student/ThesisSupervisorPage'), 'StudentThesisSupervisorPage');
const ProfessorThesisPage = lazyNamed(() => import('@/routes/professor/ThesisPages'), 'ProfessorThesisPage');
const ProfessorThesisRequestsPage = lazyNamed(() => import('@/routes/professor/ThesisPages'), 'ProfessorThesisRequestsPage');
const ProfessorThesisResearchAreasPage = lazyNamed(() => import('@/routes/professor/ThesisPages'), 'ProfessorThesisResearchAreasPage');
const AdminCurriculumCoveragePage = lazyNamed(() => import('@/routes/admin/CurriculumCoveragePage'), 'AdminCurriculumCoveragePage');
const AdminDocTemplatesPage = lazyNamed(() => import('@/routes/admin/DocTemplatesPage'), 'AdminDocTemplatesPage');
const AdminDocPrintPage = lazyNamed(() => import('@/routes/admin/DocTemplatesPage'), 'AdminDocPrintPage');
const AdminEvaluationStaffPage = lazyNamed(() => import('@/routes/admin/EvaluationStaffPage'), 'AdminEvaluationStaffPage');
const ProfessorPerformanceEvaluationPage = lazyNamed(() => import('@/routes/professor/PerformanceEvaluationPage'), 'ProfessorPerformanceEvaluationPage');
// Wave E (edu): remaining admin/professor pages
const AdminMinistryStatusPage = lazyNamed(() => import('@/routes/admin/RemainingAdminPages'), 'AdminMinistryStatusPage');
const AdminAuditPage = lazyNamed(() => import('@/routes/admin/RemainingAdminPages'), 'AdminAuditPage');
const AdminDegreePrintPage = lazyNamed(() => import('@/routes/admin/RemainingAdminPages'), 'AdminDegreePrintPage');
const ProfessorFinanceDocumentsPage = lazyNamed(() => import('@/routes/professor/FinanceDocumentsPage'), 'ProfessorFinanceDocumentsPage');
const StudentAccessPage = lazyNamed(() => import('@/routes/student/AccessRankPages'), 'StudentAccessPage');
const StudentRankPage = lazyNamed(() => import('@/routes/student/AccessRankPages'), 'StudentRankPage');
const AdminStudentPrintFormsPage = lazyNamed(() => import('@/routes/admin/PrintFormsPage'), 'AdminStudentPrintFormsPage');
const StudentTermTranscriptPage = lazyNamed(() => import('@/routes/student/TermTranscriptPage'), 'StudentTermTranscriptPage');
const AdminReportDetailPage = lazyNamed(() => import('@/routes/admin/EduReportsPage'), 'AdminReportDetailPage');
const AdminEnrollmentKpiPage = lazyNamed(() => import('@/routes/admin/EnrollmentKpiPage'), 'AdminEnrollmentKpiPage');
const AdminExamDayPage = lazyNamed(() => import('@/routes/admin/ExamDayPage'), 'AdminExamDayPage');
const AdminEnrollmentIntegrityPage = lazyNamed(() => import('@/routes/admin/EnrollmentIntegrityPage'), 'AdminEnrollmentIntegrityPage');
const AdminAttendanceListPage = lazyNamed(() => import('@/routes/admin/AttendanceListPage'), 'AdminAttendanceListPage');
const AdminAdvancedSearchPage = lazyNamed(() => import('@/routes/admin/AdvancedSearchPage'), 'AdminAdvancedSearchPage');
const AdminStudentCardDesignPage = lazyNamed(() => import('@/routes/admin/StudentCardDesignPage'), 'AdminStudentCardDesignPage');

import { AppShell } from '@/components/shell/AppShell';
import { DemoBanner, RumCollector } from '@/components/ops_parity';
import { PwaRegister } from '@/components/shell/PwaRegister';
import { ChangePassword } from '@/routes/ChangePassword';
import { LoginPage } from '@/routes/login/LoginPage';
import { RoleLanding } from '@/routes/RoleLanding';

export function App() {
  return (
    <>
      <PwaRegister /><RumCollector /><DemoBanner />
      <Suspense fallback={<div className="p-8 text-center text-xs text-muted-foreground">در حال بارگذاری…</div>}>
      <Routes>
        {/* Public routes (no shell/header) */}
        <Route path="login" element={<LoginPage />} />
        {/* Public inquiry pages (root, no shell/session) */}
        {/* Wave A gaps: verify landings redirect to /verify; track-request */}
        <Route path="verify-transcript" element={<VerifyToUnifiedPage />} />
        <Route path="verify-finance" element={<VerifyToUnifiedPage />} />
        <Route path="track-request" element={<TrackRequestPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="verify-transcript/:token" element={<VerifyTranscriptPage />} />
        <Route path="verify-finance/:token" element={<VerifyFinancePage />} />
        <Route path="verify-enrollment/:token" element={<VerifyEnrollmentPage />} />
        <Route path="exam-ticket/:token" element={<ExamTicketPage />} />
        {/* Wave A gaps: /id scanner entry */}
        <Route path="id" element={<IdScannerPage />} />
        <Route path="id/:token" element={<StudentIdCardPage />} />
        <Route path="verify-degree" element={<VerifyDegreePage />} />
        <Route path="verify-degree/:code" element={<VerifyDegreePage />} />
        <Route path="verify-certificate" element={<VerifyCertificatePage />} />
        <Route path="verify-certificate/:code" element={<VerifyCertificatePage />} />
        <Route path="open-courses" element={<OpenCoursesPage />} />
        <Route path="messenger" element={<MessengerPage />} />
        <Route path="verify" element={<VerifySearchPage />} />
        <Route path="verify/search" element={<VerifySearchPage />} />
        <Route path="verify/:code" element={<VerifyCodePage />} />
        <Route path="verify/document/:hash" element={<VerifyDocumentPage />} />
        <Route path="verify-degree/search" element={<VerifyDegreeSearchPage />} />
        <Route path="help" element={<HelpPage />} />
        {/* Wave A gaps: deep help routes */}
        <Route path="help/print/:role" element={<HelpPrintPage />} />
        <Route path="help/:role" element={<HelpRolePage />} />
        <Route path="help/:role/:slug" element={<HelpTopicPage />} />
        <Route path="manual" element={<ManualPage />} />
        <Route path="alumni" element={<AlumniPage />} />
        <Route path="proctor" element={<ProctorPage />} />
        <Route path="p/:code" element={<PublicProfilePage />} />
        <Route path="exam-handover/:token" element={<ExamHandoverPage />} />
        <Route path="change-password" element={<ChangePassword />} />
        {/* Wave D: applicant portal (public, OTP auth, no shell) */}
        <Route path="applicant" element={<ApplicantPortalPage />} />
        <Route path="applicant/receipt" element={<ApplicantReceiptPage />} />
        <Route path="applicant/receipt/print-forms" element={<ApplicantPrintFormsPage />} />

        {/* Protected shell — the session guard is inside AppShell */}
        <Route element={<AppShell />}>
          <Route index element={<RoleLanding />} />
          <Route path="student" element={<StudentDashboardPage />} />
          <Route path="student/schedule" element={<StudentSchedulePage />} />
          <Route path="student/transcript" element={<StudentTranscriptPage />} />
          <Route path="student/exam-card" element={<StudentExamCardPage />} />
          <Route path="student/enroll" element={<StudentEnrollPage />} />
          <Route path="student/enroll-confirm" element={<StudentEnrollConfirmPage />} />
          <Route path="student/virtual-classes" element={<StudentVirtualClassesPage />} />
          {/* Wave A gaps: virtual-class recordings */}
          <Route path="student/virtual-classes/recordings" element={<StudentVirtualRecordingsPage />} />
          <Route path="student/documents" element={<StudentDocumentsPage />} />
          <Route path="student/lesson-plan/:offeringId" element={<StudentLessonPlanPage />} />
          <Route path="student/requests" element={<StudentRequestsPage />} />
          <Route path="student/finance" element={<StudentFinancePage />} />
          <Route path="student/finance/transcript" element={<StudentFinanceTranscriptPage />} />
          <Route path="student/chart" element={<StudentChartPage />} />
          <Route path="student/graduation" element={<StudentGraduationPage />} />
          <Route path="student/thesis-proposal" element={<StudentThesisPage />} />
          <Route path="professor" element={<ProfessorDashboardPage />} />
          <Route path="professor/schedule" element={<ProfessorSchedulePage />} />
          <Route path="professor/contract" element={<ProfessorContractPage />} />
          <Route path="professor/documents" element={<ProfessorDocumentsPage />} />
          <Route path="professor/documents/:id" element={<ProfessorDocumentsPage />} />
          <Route path="professor/broadcast" element={<ProfessorBroadcastPage />} />
          <Route path="professor/availability" element={<ProfessorAvailabilityPage />} />
          <Route path="professor/attendance" element={<ProfessorAttendancePage />} />
          <Route path="professor/grades" element={<ProfessorGradesPage />} />
          <Route path="professor/evaluation" element={<ProfessorEvaluationPage />} />
          <Route path="professor/performance" element={<ProfessorPerformancePage />} />
          <Route path="professor/payroll" element={<ProfessorPayrollPage />} />
          <Route path="professor/online-exams" element={<ProfessorOnlineExamsHubPage />} />
          {/* Wave A gaps: professor virtual classes */}
          <Route path="professor/virtual-classes" element={<ProfessorVirtualClassesPage />} />
          <Route path="professor/virtual-classes/recordings" element={<ProfessorVirtualRecordingsPage />} />
          <Route path="professor/lesson-plan" element={<ProfessorLessonPlanPage />} />
          <Route path="professor/lesson-plan/:offeringId" element={<ProfessorLessonPlanPage />} />
          <Route path="group-manager" element={<GmCoursesPage />} />
          <Route path="group-manager/courses" element={<GmCoursesPage />} />
          <Route path="group-manager/offerings" element={<GmOfferingsPage />} />
          <Route path="group-manager/classrooms" element={<GmClassroomsPage />} />
          <Route path="group-manager/grants" element={<GmGrantsPage />} />
          <Route path="group-manager/compensatory" element={<GmCompensatoryPage />} />
          <Route path="group-manager/bypass" element={<GmBypassPage />} />
          <Route path="group-manager/equivalence" element={<GmEquivalencePage />} />
          <Route path="group-manager/no-dept" element={<GmNoDeptPage />} />
          {/* Wave A gaps: group-manager scheduling */}
          <Route path="group-manager/scheduling" element={<GmSchedulingPage />} />
          <Route path="admin" element={<AdminDashboardPage />} />
          <Route path="admin/students" element={<AdminStudentsPage />} />
          <Route path="admin/departments" element={<AdminDepartmentsPage />} />
          <Route path="admin/codes" element={<AdminCodesPage />} />
          <Route path="admin/migration" element={<AdminMigrationPage />} />
          <Route path="admin/saham" element={<AdminSahamPage />} />
          <Route path="admin/samin" element={<AdminSaminPage />} />
          <Route path="admin/code-hub" element={<AdminCodeHubPage />} />
          <Route path="admin/student-finance" element={<AdminStudentFinancePage />} />
          <Route path="admin/login-showcase" element={<AdminLoginShowcasePage />} />
          <Route path="admin/regulations" element={<AdminRegulationsPage />} />
          <Route path="admin/edu-expert-assign" element={<AdminEduExpertAssignPage />} />
          <Route path="admin/scheduling" element={<AdminSchedulingPage />} />
          <Route path="admin/broadcast" element={<AdminBroadcastPage />} />
          <Route path="admin/bypass" element={<AdminBypassPage />} />
          <Route path="admin/class-sessions" element={<AdminClassSessionsPage />} />
          <Route path="admin/exams/handover" element={<AdminExamHandoverPage />} />
          <Route path="admin/offering-editor" element={<AdminOfferingEditorPage />} />
          <Route path="admin/schedule-conflicts" element={<AdminScheduleConflictsPage />} />
          <Route path="admin/payroll/simulator" element={<PayrollSimulatorPage />} />
          <Route path="admin/staff" element={<AdminStaffPage />} />
          <Route path="admin/offerings" element={<AdminOfferingsPage />} />
          <Route path="admin/evaluations" element={<AdminEvaluationsPage />} />
          <Route path="admin/weekly-board" element={<AdminWeeklyBoardPage />} />
          <Route path="admin/weekly-board/door-sign" element={<AdminDoorSignPage />} />
          <Route path="admin/settings" element={<AdminSettingsPage />} />
          <Route path="admin/exams" element={<AdminExamsPage />} />
          <Route path="admin/attendance-manual" element={<AdminManualAttendancePage />} />
          <Route path="admin/attendance-control" element={<AdminAttendanceControlPage />} />
          <Route path="admin/finance" element={<AdminFinancePage />} />
          <Route path="admin/finance/reports" element={<AdminFinanceReportsPage />} />
          <Route path="admin/finance/reports/student-statement" element={<AdminStudentStatementPage />} />
          <Route path="admin/finance/student/:id" element={<AdminFinanceStudentDetailPage />} />
          <Route path="admin/finance/student/:id/manage" element={<AdminStudentFinanceRoute />} />
          <Route path="admin/course-finance" element={<AdminCourseFinancePage />} />
          <Route path="admin/payroll" element={<AdminPayrollPage />} />
          <Route path="admin/payroll/roles" element={<PayrollRolesPage />} />
          <Route path="admin/payroll/teaching-roles" element={<TeachingRolesPage />} />
          <Route path="admin/payroll/coverage" element={<PayrollCoveragePage />} />
          <Route path="admin/payroll/decrees" element={<PayrollDecreesPage />} />
          <Route path="admin/payroll/regs-objections" element={<PayrollRegsObjectionsPage />} />
          <Route path="admin/payroll/operations" element={<PayrollOperationsPage />} />
          <Route path="admin/payroll/exam-payments" element={<PayrollOperationsPage />} />
          <Route path="admin/payroll/objections" element={<PayrollRegsObjectionsPage />} />
          <Route path="admin/payroll/regulations" element={<PayrollRegsObjectionsPage />} />
          <Route path="admin/payroll/thesis" element={<PayrollOperationsPage />} />
          <Route path="admin/finance/rules" element={<AdminFinanceRulesPage />} />
          <Route path="admin/finance/advanced" element={<AdminFinanceAdvancedPage />} />
          <Route path="admin/finance/student-formula" element={<AdminFinanceAdvancedPage />} />
          <Route path="admin/finance/time-control" element={<AdminFinanceAdvancedPage />} />
          <Route path="admin/finance/welfare" element={<AdminWelfarePage />} />
          <Route path="admin/finance/pos" element={<AdminPosPage />} />
          {/* Wave C finance/accounting */}
          <Route path="admin/accounting" element={<AdminAccountingPage />} />
          <Route path="admin/finance/base-data" element={<AdminFinanceBaseDataPage />} />
          <Route path="admin/finance/payments" element={<AdminFinancePaymentsPage />} />
          <Route path="admin/finance/reconciliation" element={<AdminFinanceReconciliationPage />} />
          <Route path="admin/finance/course-tuition" element={<AdminFinanceCourseTuitionPage />} />
          <Route path="admin/finance/desk" element={<AdminFinanceDeskPage />} />
          <Route path="admin/finance/coefficients" element={<AdminFinanceRulesPage />} />
          <Route path="admin/finance/subject-fees" element={<AdminFinanceRulesPage />} />
          <Route path="admin/finance/reports/faculty-financial" element={<AdminFacultyFinancialPage />} />
          <Route path="admin/finance/reports/semester-financial" element={<AdminSemesterFinancialPage />} />
          <Route path="admin/finance/reports/ops-health" element={<AdminFinanceOpsHealthPage />} />
          <Route path="admin/workflows" element={<AdminWorkflowsPage />} />
          <Route path="admin/archive" element={<AdminArchivePage />} />
          <Route path="admin/discipline" element={<AdminDisciplinePage />} />
          <Route path="admin/council" element={<AdminCouncilPage />} />
          <Route path="admin/warnings" element={<AdminWarningsPage />} />
          <Route path="admin/graduation" element={<AdminGraduationPage />} />
          <Route path="admin/student-cards" element={<AdminStudentCardsPage />} />
          <Route path="admin/student-cards/card/:studentId" element={<StudentCardPrintPage />} />
          <Route path="admin/dorm" element={<AdminDormPage />} />
          <Route path="admin/admissions" element={<AdminAdmissionsPage />} />
          <Route path="admin/enrollment-approvals" element={<AdminEnrollmentApprovalsPage />} />
          <Route path="admin/enrollment-confirmation" element={<AdminEnrollmentConfirmationPage />} />
          <Route path="admin/course-merge" element={<AdminCourseMergePage />} />
          <Route path="admin/equivalence-clusters" element={<AdminEquivalenceClustersPage />} />
          <Route path="admin/manual-enroll" element={<AdminManualEnrollPage />} />
          <Route path="admin/group-transfer" element={<AdminGroupTransferPage />} />
          <Route path="admin/tuition" element={<AdminTuitionRulesPage />} />
          <Route path="admin/tuition/tariff" element={<AdminTuitionTariffPage />} />
          <Route path="admin/defense-scheduling" element={<AdminDefenseSchedulingPage />} />
          <Route path="admin/short-courses" element={<AdminShortCoursesPage />} />
          <Route path="admin/lesson-plans" element={<AdminLessonPlansPage />} />
          <Route path="admin/regulation-check" element={<AdminRegulationCheckPage />} />
          <Route path="admin/grade-status-codes" element={<AdminGradeCodesPage />} />
          <Route path="admin/bi" element={<AdminBiPage />} />
          <Route path="admin/sanjesh-import" element={<AdminSanjeshImportPage />} />
          <Route path="admin/reports" element={<AdminEduReportsPage />} />
          <Route path="admin/reports/builder" element={<AdminReportsBuilderPage />} />
          <Route path="admin/reports/saved" element={<AdminReportsSavedPage />} />
          <Route path="admin/virtual-classes" element={<VirtualClassesAdminPage />} />
          <Route path="admin/grade-objections" element={<GradeObjectionsPage />} />
          <Route path="admin/expert-scopes" element={<ExpertScopesPage />} />
          <Route path="admin/permissions" element={<PermissionsPage />} />
          <Route path="admin/universities" element={<UniversitiesPage />} />
          <Route path="admin/sama-sync" element={<SamaSyncPage />} />
          <Route path="admin/backup" element={<AdminBackupPage />} />
          <Route path="admin/terms" element={<AdminTermsPage />} />
          <Route path="admin/grades/audit" element={<AdminGradesAuditPage />} />
          <Route path="admin/saham/settings" element={<AdminSahamSettingsPage />} />
          <Route path="admin/compliance-policy" element={<AdminCompliancePolicyPage />} />
          {/* Wave A gaps: sanjesh entry */}
          <Route path="admin/sanjesh" element={<SanjeshFilesPage />} />
          <Route path="admin/sanjesh/templates" element={<SanjeshTemplatesPage />} />
          <Route path="admin/sanjesh/templates/:key" element={<SanjeshTemplateDetailPage />} />
          <Route path="admin/sanjesh/:id/fields" element={<SanjeshFieldsPage />} />
          <Route path="admin/sanjesh/:id/values" element={<SanjeshValuesPage />} />
          <Route path="admin/sanjesh/:id/rows" element={<SanjeshRowsPage />} />
          <Route path="admin/sanjesh/:id/rows/:rowId" element={<SanjeshRowDetailPage />} />
          <Route path="admin/sanjesh/:id/matched" element={<SanjeshMatchedPage />} />
          <Route path="admin/sanjesh/:id/enrolled" element={<SanjeshEnrolledPage />} />
          <Route path="admin/c/:group" element={<AdminCategoryPage />} />
          <Route path="admin/curriculum" element={<AdminCurriculumPage />} />
          <Route path="admin/templates" element={<AdminTemplatesPage />} />
          {/* ── Online exams / proctoring (wave B port) ── */}
          <Route path="admin/question-bank" element={<QuestionBankPage />} />
          <Route path="admin/online-exams" element={<OnlineExamsListPage />} />
          <Route path="admin/online-exams/reports" element={<OnlineExamReportsPage />} />
          <Route path="admin/online-exams/:id" element={<OnlineExamBuilderPage />} />
          <Route path="admin/online-exams/:id/grading" element={<OnlineExamGradingPage />} />
          <Route path="admin/online-exams/:id/monitor" element={<OnlineExamMonitorPage />} />
          <Route path="admin/online-exams/:id/report" element={<OnlineExamReportPage />} />
          <Route path="admin/exam-reviews" element={<ExamReviewsPage />} />
          <Route path="admin/exam-reviews/:id" element={<ExamReviewDetailPage />} />
          <Route path="student/online-exams" element={<StudentOnlineExamsPage />} />
          <Route path="student/online-exams/:id/check" element={<ExamCheckPage />} />
          <Route path="student/online-exams/attempt/:attemptId" element={<AttemptRunnerPage />} />
          {/* Wave D communications */}
          <Route path="student/messages" element={<StudentMessagesPage />} />
          <Route path="student/polls" element={<PollsVotePage />} />
          <Route path="student/welfare" element={<StudentWelfarePage />} />
          <Route path="professor/messages" element={<ProfessorMessagesPage />} />
          <Route path="professor/polls" element={<ProfessorPollsPage />} />
          <Route path="admin/announcements" element={<AdminAnnouncementsPage />} />
          <Route path="admin/messages" element={<AdminMessagesPage />} />
          <Route path="admin/polls" element={<AdminPollsPage />} />
          <Route path="admin/org-posts" element={<AdminOrgPostsPage />} />
          <Route path="admin/term-windows" element={<AdminTermWindowsPage />} />
          <Route path="admin/supervisor-reviews" element={<AdminSupervisorReviewsPage />} />
          <Route path="admin/welfare-requests" element={<AdminWelfareRequestsPage />} />
          <Route path="admin/admissions/applicants" element={<AdminApplicantsPage />} />
          {/* Wave E (edu): thesis quotas/supervision */}
          <Route path="admin/thesis-quotas" element={<AdminThesisQuotasPage />} />
          <Route path="student/thesis-supervisor" element={<StudentThesisSupervisorPage />} />
          <Route path="professor/thesis" element={<ProfessorThesisPage />} />
          <Route path="professor/thesis-requests" element={<ProfessorThesisRequestsPage />} />
          <Route path="professor/thesis-research-areas" element={<ProfessorThesisResearchAreasPage />} />
          <Route path="admin/curriculum/coverage" element={<AdminCurriculumCoveragePage />} />
          {/* Wave E (edu): document templates + docx print (0151) */}
          <Route path="admin/documents/templates" element={<AdminDocTemplatesPage />} />
          <Route path="admin/documents/print/:kind" element={<AdminDocPrintPage />} />
          {/* Wave E (edu): evaluation staff + performance-evaluation (0177) */}
          <Route path="admin/evaluation-staff" element={<AdminEvaluationStaffPage />} />
          <Route path="professor/performance-evaluation" element={<ProfessorPerformanceEvaluationPage />} />
          {/* Wave E (edu): remaining admin/professor pages */}
          <Route path="admin/ministry-status" element={<AdminMinistryStatusPage />} />
          <Route path="admin/audit" element={<AdminAuditPage />} />
          <Route path="admin/graduation/degree-print/:id" element={<AdminDegreePrintPage />} />
          <Route path="professor/finance-documents" element={<ProfessorFinanceDocumentsPage />} />
          <Route path="student/access" element={<StudentAccessPage />} />
          <Route path="student/rank" element={<StudentRankPage />} />
          <Route path="admin/students/print-forms" element={<AdminStudentPrintFormsPage />} />
          <Route path="student/transcript/term" element={<StudentTermTranscriptPage />} />
          <Route path="admin/reports/enrollment-kpi" element={<AdminEnrollmentKpiPage />} />
          <Route path="admin/exam-day" element={<AdminExamDayPage />} />
          <Route path="admin/enrollment-integrity" element={<AdminEnrollmentIntegrityPage />} />
          <Route path="admin/attendance-list" element={<AdminAttendanceListPage />} />
          <Route path="admin/search" element={<AdminAdvancedSearchPage />} />
          <Route path="admin/student-cards/design" element={<AdminStudentCardDesignPage />} />
          <Route path="admin/reports/:id" element={<AdminReportDetailPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
    </>
  );
}
