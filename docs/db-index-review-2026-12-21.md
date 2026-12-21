# بررسی تفصیلی ایندکس‌ها — ۲۱ دسامبر ۲۰۲۶

> فقط‌خواندنی؛ هیچ ایندکس یا داده‌ای تغییر نکرد.

## خلاصه

- کاندیدهای بی‌استفاده (سقف ۱۰۰): **100**
- جفت‌های ایندکس دقیقاً تکراری: **8**
- ایندکس‌های بزرگ با bloat تخمینی ≥ ۲۵٪: **0**
- آخرین reset آماره‌ها: **نامشخص**

> اگر reset آماره‌ها اخیر باشد، `idx_scan=0` فقط نشان‌دهندهٔ دورهٔ کوتاه مشاهده است و برای حذف کافی نیست.

## ۱) کاندیدهای بی‌استفاده — با تعریف و وابستگی

| schema | table | index | size | idx_scan | constraint | table_size | est_rows | table_seq_scan | table_idx_scan | definition |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| public | legacy_grades | idx_legacy_grades_student | 53 MB | 0 | — | 385 MB | 1084088 | 18 | 25 | CREATE INDEX idx_legacy_grades_student ON public.legacy_grades USING btree ("studentCode", "termCode", "courseCode") |
| public | student_ledger | idx_student_ledger_ref_type | 23 MB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_student_ledger_ref_type ON public.student_ledger USING btree ("referenceId", "transactionType") |
| public | student_ledger | idx_ledger_uni_id | 14 MB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_ledger_uni_id ON public.student_ledger USING btree ("universityId", id DESC) |
| public | student_ledger | idx_student_ledger_receipt_no | 10 MB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_student_ledger_receipt_no ON public.student_ledger USING btree ("receiptNo") |
| public | enrollments | idx_enr_offering_pg | 8432 kB | 0 | — | 179 MB | 695892 | 90 | 52817 | CREATE INDEX idx_enr_offering_pg ON public.enrollments USING btree ("offeringId") |
| public | student_ledger | idx_student_ledger_fin_term | 6528 kB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_student_ledger_fin_term ON public.student_ledger USING btree ("financialTermId") |
| public | student_ledger | idx_student_ledger_deposit_type | 6176 kB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_student_ledger_deposit_type ON public.student_ledger USING btree ("depositType") |
| public | users | idx_users_nc_blind | 5392 kB | 0 | — | 42 MB | 38895 | 72 | 67705 | CREATE INDEX idx_users_nc_blind ON public.users USING btree ("nationalCodeBlindIndex", "universityId") |
| public | student_ledger | idx_ledger_uni_type | 5144 kB | 0 | — | 289 MB | 441534 | 19 | 27 | CREATE INDEX idx_ledger_uni_type ON public.student_ledger USING btree ("universityId", "transactionType", "depositType") |
| public | student_term_states | idx_sts_term_student | 2632 kB | 0 | — | 31 MB | 118699 | 18 | 9 | CREATE INDEX idx_sts_term_student ON public.student_term_states USING btree ("termId", "studentId") |
| public | tuition_term_tariff | idx_tuition_term_tariff_lookup | 2416 kB | 0 | — | 27 MB | 32871 | 18 | 6 | CREATE INDEX idx_tuition_term_tariff_lookup ON public.tuition_term_tariff USING btree ("universityId", "termCode", "majorId", "entryYear") |
| public | students | students_entryYear_idx | 2096 kB | 0 | — | 50 MB | 50898 | 91 | 263266 | CREATE INDEX "students_entryYear_idx" ON public.students USING btree ("entryYear") |
| public | online_exam_attempts | idx_oea_live | 2072 kB | 0 | — | 3928 kB | 0 | 18 | 0 | CREATE INDEX idx_oea_live ON public.online_exam_attempts USING btree ("examId", status, "lastHeartbeatAt" DESC) |
| public | course_offerings | idx_co_active_history | 1960 kB | 0 | — | 23 MB | 67553 | 64 | 339107 | CREATE INDEX idx_co_active_history ON public.course_offerings USING btree ("courseId", "termId", "professorId") WHERE ("isActive" = 1) |
| public | students | students_status_idx | 1800 kB | 0 | — | 50 MB | 50898 | 91 | 263266 | CREATE INDEX students_status_idx ON public.students USING btree (status) |
| public | students | idx_students_personId | 1384 kB | 0 | — | 50 MB | 50898 | 91 | 263266 | CREATE INDEX "idx_students_personId" ON public.students USING btree ("personId") |
| public | schedules | idx_schedules_room_type | 1008 kB | 0 | — | 12 MB | 64086 | 54 | 361 | CREATE INDEX idx_schedules_room_type ON public.schedules USING btree ("roomId", "scheduleType") |
| public | users | idx_users_personId | 664 kB | 0 | — | 42 MB | 38895 | 72 | 67705 | CREATE INDEX "idx_users_personId" ON public.users USING btree ("personId") |
| public | enrollments | idx_enr_pending_grade | 648 kB | 0 | — | 179 MB | 695892 | 90 | 52817 | CREATE INDEX idx_enr_pending_grade ON public.enrollments USING btree ("offeringId") WHERE (((status)::text = 'REGISTERED'::text) AND ((COALESCE("gradeStatus", ''::character varying))::text <> 'FINALIZED'::text)) |
| public | course_offerings | idx_offerings_professor_term | 624 kB | 0 | — | 23 MB | 67553 | 64 | 339107 | CREATE INDEX idx_offerings_professor_term ON public.course_offerings USING btree ("professorId", "termId") WHERE ("professorId" IS NOT NULL) |
| public | online_exam_attempt_questions | idx_oeaq_attempt | 568 kB | 0 | — | 11 MB | 0 | 18 | 0 | CREATE INDEX idx_oeaq_attempt ON public.online_exam_attempt_questions USING btree ("attemptId") |
| public | online_exam_events | idx_oee_type_at | 552 kB | 0 | — | 1288 kB | 0 | 18 | 0 | CREATE INDEX idx_oee_type_at ON public.online_exam_events USING btree (type, at DESC) |
| public | course_offerings | idx_course_offerings_edu_expert | 488 kB | 0 | — | 23 MB | 67553 | 64 | 339107 | CREATE INDEX idx_course_offerings_edu_expert ON public.course_offerings USING btree ("eduExpertUserId") |
| public | offering_professors | idx_offering_prof_role | 480 kB | 0 | — | 5952 kB | 29368 | 55 | 10864 | CREATE INDEX idx_offering_prof_role ON public.offering_professors USING btree (role, "staffId") |
| public | online_exam_events | idx_oee_attempt_at | 408 kB | 0 | — | 1288 kB | 0 | 18 | 0 | CREATE INDEX idx_oee_attempt_at ON public.online_exam_events USING btree ("attemptId", at DESC) |
| public | online_exam_attempt_questions | idx_oeaq_exam_question | 360 kB | 0 | — | 11 MB | 0 | 18 | 0 | CREATE INDEX idx_oeaq_exam_question ON public.online_exam_attempt_questions USING btree ("examQuestionId") |
| public | notifications | idx_notif_user_pg | 328 kB | 0 | — | 2536 kB | 8423 | 18 | 0 | CREATE INDEX idx_notif_user_pg ON public.notifications USING btree ("userId") |
| public | sama_enr_14051 | sama_enr_14051_stno | 240 kB | 0 | — | 1512 kB | 20567 | 18 | 0 | CREATE INDEX sama_enr_14051_stno ON public.sama_enr_14051 USING btree (stno) |
| public | notification_deliveries | idx_notif_deliv_uni | 224 kB | 0 | — | 10 MB | 25542 | 24 | 0 | CREATE INDEX idx_notif_deliv_uni ON public.notification_deliveries USING btree ("universityId") |
| public | online_exam_attempts | idx_oea_student | 200 kB | 0 | — | 3928 kB | 0 | 18 | 0 | CREATE INDEX idx_oea_student ON public.online_exam_attempts USING btree ("studentId", "examId") |
| public | sama_enr_14051 | sama_enr_14051_crs | 184 kB | 0 | — | 1512 kB | 20567 | 18 | 0 | CREATE INDEX sama_enr_14051_crs ON public.sama_enr_14051 USING btree (crs) |
| public | courses | courses_degreeLevelId_idx | 176 kB | 0 | — | 3464 kB | 6934 | 13867 | 344269 | CREATE INDEX "courses_degreeLevelId_idx" ON public.courses USING btree ("degreeLevelId") |
| public | online_exam_attempts | idx_oea_exam_status | 136 kB | 0 | — | 3928 kB | 0 | 18 | 0 | CREATE INDEX idx_oea_exam_status ON public.online_exam_attempts USING btree ("examId", status) |
| public | tuition_price_code_templates | idx_tuition_price_code_lookup | 128 kB | 0 | — | 1032 kB | 1714 | 21 | 0 | CREATE INDEX idx_tuition_price_code_lookup ON public.tuition_price_code_templates USING btree ("universityId", "majorId", "entryYear", "entryTerm") |
| public | notifications | idx_notifications_uni | 120 kB | 0 | — | 2536 kB | 8423 | 18 | 0 | CREATE INDEX idx_notifications_uni ON public.notifications USING btree ("universityId") |
| public | sessions | sessions_userId_idx | 112 kB | 0 | — | 960 kB | 2 | 367 | 3859 | CREATE INDEX "sessions_userId_idx" ON public.sessions USING btree ("userId") |
| public | sessions | idx_sessions_user_pg | 112 kB | 0 | — | 960 kB | 2 | 367 | 3859 | CREATE INDEX idx_sessions_user_pg ON public.sessions USING btree ("userId") |
| public | courses | courses_departmentId_idx | 112 kB | 0 | — | 3464 kB | 6934 | 13867 | 344269 | CREATE INDEX "courses_departmentId_idx" ON public.courses USING btree ("departmentId") |
| public | curriculum_versions | curriculum_versions_resolution_idx | 48 kB | 0 | — | 448 kB | 250 | 45 | 16098 | CREATE INDEX curriculum_versions_resolution_idx ON public.curriculum_versions USING btree ("majorId", "entryYearFrom", "entryYearTo") |
| public | tuition_rules | idx_tuition_rules_clinical | 40 kB | 0 | — | 1280 kB | 1842 | 44 | 0 | CREATE INDEX idx_tuition_rules_clinical ON public.tuition_rules USING btree ("clinicalPhase") |
| public | tuition_rules | idx_tuition_rules_faculty | 40 kB | 0 | — | 1280 kB | 1842 | 44 | 0 | CREATE INDEX idx_tuition_rules_faculty ON public.tuition_rules USING btree ("facultyId") |
| public | tuition_rules | idx_tuition_rules_entry_term | 40 kB | 0 | — | 1280 kB | 1842 | 44 | 0 | CREATE INDEX idx_tuition_rules_entry_term ON public.tuition_rules USING btree ("entryTermId") |
| public | tuition_rules | idx_tuition_rules_current_term | 40 kB | 0 | — | 1280 kB | 1842 | 44 | 0 | CREATE INDEX idx_tuition_rules_current_term ON public.tuition_rules USING btree ("currentTermId") |
| public | user_merge_staging | user_merge_staging_class_idx | 16 kB | 0 | — | 464 kB | 170 | 18 | 0 | CREATE INDEX user_merge_staging_class_idx ON public.user_merge_staging USING btree ("runId", "mergeClass") |
| public | evaluation_responses | idx_eval_resp_offering | 16 kB | 0 | — | 104 kB | 8 | 2231 | 0 | CREATE INDEX idx_eval_resp_offering ON public.evaluation_responses USING btree ("offeringId") |
| public | saved_reports | idx_saved_reports_uni | 16 kB | 0 | — | 80 kB | 0 | 18 | 0 | CREATE INDEX idx_saved_reports_uni ON public.saved_reports USING btree ("universityId") |
| public | thesis_supervision_request_events | idx_thesis_request_event_request | 16 kB | 0 | — | 48 kB | 0 | 18 | 0 | CREATE INDEX idx_thesis_request_event_request ON public.thesis_supervision_request_events USING btree ("requestId", "createdAt") |
| public | academic_terms | idx_academic_terms_sortOrder | 16 kB | 0 | — | 320 kB | 332 | 381 | 1594 | CREATE INDEX "idx_academic_terms_sortOrder" ON public.academic_terms USING btree ("sortOrder") |
| public | student_documents | idx_student_documents_request | 16 kB | 0 | — | 64 kB | 3 | 20 | 0 | CREATE INDEX idx_student_documents_request ON public.student_documents USING btree ("requestId") |
| public | sanjesh_file_fields | idx_sanjesh_file_fields_file | 16 kB | 0 | — | 120 kB | 57 | 28 | 0 | CREATE INDEX idx_sanjesh_file_fields_file ON public.sanjesh_file_fields USING btree ("fileId") |
| public | compliance_policy_overrides | idx_compliance_override_key | 16 kB | 0 | — | 80 kB | 0 | 315 | 0 | CREATE INDEX idx_compliance_override_key ON public.compliance_policy_overrides USING btree (key) |
| public | online_exam_defs | idx_oe_defs_window | 16 kB | 0 | — | 80 kB | 2 | 30 | 41 | CREATE INDEX idx_oe_defs_window ON public.online_exam_defs USING btree ("startAt", "endAt") WHERE ((status)::text = ANY ((ARRAY['PUBLISHED'::character varying, 'RUNNING'::character varying])::text[])) |
| public | saham_institute_codes | idx_saham_inst_fac | 16 kB | 0 | — | 88 kB | 8 | 18 | 144 | CREATE INDEX idx_saham_inst_fac ON public.saham_institute_codes USING btree ("facultyId") |
| public | scheduled_warnings | idx_scheduled_warnings_student | 16 kB | 0 | — | 64 kB | 1 | 287 | 0 | CREATE INDEX idx_scheduled_warnings_student ON public.scheduled_warnings USING btree ("studentId") |
| public | classroom_edu_experts | idx_classroom_edu_experts_user | 16 kB | 0 | — | 56 kB | 47 | 18 | 0 | CREATE INDEX idx_classroom_edu_experts_user ON public.classroom_edu_experts USING btree ("userId") |
| public | saved_reports | idx_saved_reports_owner | 16 kB | 0 | — | 80 kB | 0 | 18 | 0 | CREATE INDEX idx_saved_reports_owner ON public.saved_reports USING btree ("ownerUserId") |
| public | online_exam_offerings | idx_oe_offerings_offering | 16 kB | 0 | — | 40 kB | 0 | 18 | 15 | CREATE INDEX idx_oe_offerings_offering ON public.online_exam_offerings USING btree ("offeringId") |
| public | login_slides | idx_login_slides_scope | 16 kB | 0 | — | 48 kB | 3 | 15619 | 0 | CREATE INDEX idx_login_slides_scope ON public.login_slides USING btree ("universityId", "isActive", "sortOrder") |
| public | evaluation_responses | idx_eval_resp_source | 16 kB | 0 | — | 104 kB | 8 | 2231 | 0 | CREATE INDEX idx_eval_resp_source ON public.evaluation_responses USING btree ("periodId", "offeringId", source) |
| public | document_verify_codes | idx_dvc_expires | 16 kB | 0 | — | 96 kB | 62 | 20 | 0 | CREATE INDEX idx_dvc_expires ON public.document_verify_codes USING btree ("expiresAt") |
| public | departments | departments_headStaffId_idx | 16 kB | 0 | — | 96 kB | 77 | 431 | 110 | CREATE INDEX "departments_headStaffId_idx" ON public.departments USING btree ("headStaffId") |
| public | teaching_rates | idx_rates_rank_degree_base | 16 kB | 0 | — | 40 kB | 9 | 18 | 0 | CREATE INDEX idx_rates_rank_degree_base ON public.teaching_rates USING btree ("academicRank", degree, "academicBase") |
| public | thesis_supervisor_quotas | idx_thesis_quota_major | 16 kB | 0 | — | 80 kB | 0 | 18 | 1 | CREATE INDEX idx_thesis_quota_major ON public.thesis_supervisor_quotas USING btree ("universityId", "academicYear", "majorId", status) |
| public | sanjesh_file_rows | idx_sanjesh_file_rows_hash | 16 kB | 0 | — | 1040 kB | 50 | 30 | 2 | CREATE INDEX idx_sanjesh_file_rows_hash ON public.sanjesh_file_rows USING btree ("fileId", "rowHash") |
| public | evaluation_questions | idx_eval_q_form_axis | 16 kB | 0 | — | 48 kB | 0 | 2158 | 0 | CREATE INDEX idx_eval_q_form_axis ON public.evaluation_questions USING btree ("formId", "axisLabel") |
| public | virtual_classrooms | virtual_classrooms_meeting_idx | 16 kB | 0 | — | 40 kB | 1 | 60 | 0 | CREATE INDEX virtual_classrooms_meeting_idx ON public.virtual_classrooms USING btree ("bbbMeetingId") |
| public | thesis_progress | idx_thesis_progress_student | 16 kB | 0 | — | 112 kB | 0 | 56 | 0 | CREATE INDEX idx_thesis_progress_student ON public.thesis_progress USING btree ("studentId") |
| public | thesis_quota_events | idx_thesis_quota_event_quota | 16 kB | 0 | — | 48 kB | 0 | 18 | 0 | CREATE INDEX idx_thesis_quota_event_quota ON public.thesis_quota_events USING btree ("quotaId", "createdAt") |
| public | geo_cities | idx_geo_cities_code | 16 kB | 0 | — | 168 kB | 485 | 43 | 0 | CREATE INDEX idx_geo_cities_code ON public.geo_cities USING btree (code) |
| public | saham_value_maps | idx_saham_value_map_field | 16 kB | 0 | — | 56 kB | 50 | 18 | 0 | CREATE INDEX idx_saham_value_map_field ON public.saham_value_maps USING btree (field) |
| public | sanjesh_files | idx_sanjesh_files_uni | 16 kB | 0 | — | 96 kB | 1 | 30 | 0 | CREATE INDEX idx_sanjesh_files_uni ON public.sanjesh_files USING btree ("universityId") |
| public | scheduled_warnings | idx_scheduled_warnings_due | 16 kB | 0 | — | 64 kB | 1 | 287 | 0 | CREATE INDEX idx_scheduled_warnings_due ON public.scheduled_warnings USING btree (status, "sendAt") |
| public | sanjesh_templates | idx_sanjesh_templates_kind_year | 16 kB | 0 | — | 128 kB | 4 | 19 | 0 | CREATE INDEX idx_sanjesh_templates_kind_year ON public.sanjesh_templates USING btree ("examKind", "examYear") |
| public | student_documents | idx_student_documents_person | 16 kB | 0 | — | 64 kB | 3 | 20 | 0 | CREATE INDEX idx_student_documents_person ON public.student_documents USING btree ("personUserId", id DESC) |
| public | evaluation_responses | idx_eval_resp_period_offering | 16 kB | 0 | — | 104 kB | 8 | 2231 | 0 | CREATE INDEX idx_eval_resp_period_offering ON public.evaluation_responses USING btree ("periodId", "offeringId") |
| public | schedule_conflict_reviews | idx_sconflict_entity | 16 kB | 0 | — | 80 kB | 0 | 18 | 0 | CREATE INDEX idx_sconflict_entity ON public.schedule_conflict_reviews USING btree (kind, "entityId") |
| public | admissions_staging | idx_adm_stg_file | 16 kB | 0 | — | 384 kB | 50 | 19 | 2 | CREATE INDEX idx_adm_stg_file ON public.admissions_staging USING btree ("fileId", "rowNo") |
| public | online_exam_questions | idx_oeq_pool | 16 kB | 0 | — | 120 kB | 4 | 21 | 0 | CREATE INDEX idx_oeq_pool ON public.online_exam_questions USING btree ("examId", "poolGroupId") |
| public | student_requests | idx_student_requests_target_major | 16 kB | 0 | — | 160 kB | 4 | 158 | 28 | CREATE INDEX idx_student_requests_target_major ON public.student_requests USING btree ("targetMajorId") |
| public | admissions_staging | idx_adm_stg_nc_blind | 16 kB | 0 | — | 384 kB | 50 | 19 | 2 | CREATE INDEX idx_adm_stg_nc_blind ON public.admissions_staging USING btree ("nationalCodeBlindIndex") |
| public | thesis_supervision_requests | idx_thesis_request_student | 16 kB | 0 | — | 96 kB | 0 | 21 | 11 | CREATE INDEX idx_thesis_request_student ON public.thesis_supervision_requests USING btree ("studentId", status) |
| public | course_offering_edu_experts | idx_co_edu_experts_user | 16 kB | 0 | — | 56 kB | 0 | 18 | 0 | CREATE INDEX idx_co_edu_experts_user ON public.course_offering_edu_experts USING btree ("userId") |
| public | sanjesh_files | idx_sanjesh_files_status | 16 kB | 0 | — | 96 kB | 1 | 30 | 0 | CREATE INDEX idx_sanjesh_files_status ON public.sanjesh_files USING btree (status) |
| public | online_exam_questions | idx_oeq_section | 16 kB | 0 | — | 120 kB | 4 | 21 | 0 | CREATE INDEX idx_oeq_section ON public.online_exam_questions USING btree ("sectionId") |
| public | student_requests | idx_req_student | 16 kB | 0 | — | 160 kB | 4 | 158 | 28 | CREATE INDEX idx_req_student ON public.student_requests USING btree ("studentId") |
| public | gl_accounts | idx_gl_accounts_uni_type | 16 kB | 0 | — | 56 kB | 0 | 18 | 0 | CREATE INDEX idx_gl_accounts_uni_type ON public.gl_accounts USING btree ("universityId", type) |
| public | persons | idx_persons_nc_blind | 16 kB | 0 | — | 64 kB | 0 | 18 | 0 | CREATE INDEX idx_persons_nc_blind ON public.persons USING btree ("canonicalNationalCodeBlindIndex") |
| public | sanjesh_file_rows | idx_sanjesh_file_rows_status | 16 kB | 0 | — | 1040 kB | 50 | 30 | 2 | CREATE INDEX idx_sanjesh_file_rows_status ON public.sanjesh_file_rows USING btree ("matchStatus") |
| public | sanjesh_file_rows | idx_sanjesh_file_rows_nc_blind | 16 kB | 0 | — | 1040 kB | 50 | 30 | 2 | CREATE INDEX idx_sanjesh_file_rows_nc_blind ON public.sanjesh_file_rows USING btree ("nationalCodeBlindIndex") |
| public | online_exam_questions | idx_oeq_exam | 16 kB | 0 | — | 120 kB | 4 | 21 | 0 | CREATE INDEX idx_oeq_exam ON public.online_exam_questions USING btree ("examId", "order") |
| public | sanjesh_files | idx_sanjesh_files_hash | 16 kB | 0 | — | 96 kB | 1 | 30 | 0 | CREATE INDEX idx_sanjesh_files_hash ON public.sanjesh_files USING btree ("fileHash") |
| public | evaluation_responses | idx_eval_resp_question | 16 kB | 0 | — | 104 kB | 8 | 2231 | 0 | CREATE INDEX idx_eval_resp_question ON public.evaluation_responses USING btree ("questionId") |
| public | sanjesh_files | idx_sanjesh_files_term | 16 kB | 0 | — | 96 kB | 1 | 30 | 0 | CREATE INDEX idx_sanjesh_files_term ON public.sanjesh_files USING btree ("termId") |
| public | schedule_conflict_reviews | idx_sconflict_term | 16 kB | 0 | — | 80 kB | 0 | 18 | 0 | CREATE INDEX idx_sconflict_term ON public.schedule_conflict_reviews USING btree ("termId") |
| public | messenger_link_tokens | ix_messenger_link_tokens_user | 16 kB | 0 | — | 88 kB | 0 | 21 | 0 | CREATE INDEX ix_messenger_link_tokens_user ON public.messenger_link_tokens USING btree ("userId") |
| public | irandoc_logs | idx_irandoc_logs_student_type | 16 kB | 0 | — | 48 kB | 0 | 18 | 0 | CREATE INDEX idx_irandoc_logs_student_type ON public.irandoc_logs USING btree ("studentId", "checkType") |
| public | professor_class_attendance | idx_prof_attendance_session_staff | 16 kB | 0 | — | 48 kB | 33 | 21 | 0 | CREATE INDEX idx_prof_attendance_session_staff ON public.professor_class_attendance USING btree ("sessionId", "staffId") |
| public | compliance_policy_overrides | idx_compliance_override_uni | 16 kB | 0 | — | 80 kB | 0 | 315 | 0 | CREATE INDEX idx_compliance_override_uni ON public.compliance_policy_overrides USING btree ("universityId") |
| public | question_bank_items | idx_qbi_course | 16 kB | 0 | — | 80 kB | 0 | 20 | 0 | CREATE INDEX idx_qbi_course ON public.question_bank_items USING btree ("courseId") |
| public | student_class_attendance | idx_att_session_pg | 16 kB | 0 | — | 88 kB | 219 | 21 | 0 | CREATE INDEX idx_att_session_pg ON public.student_class_attendance USING btree ("sessionId") |

## ۲) ایندکس‌های دقیقاً تکراری

| table | index_a | size_a | index_b | size_b |
| --- | --- | --- | --- | --- |
| enrollments | idx_enr_offering_pg | 8432 kB | idx_enr_offering | 6240 kB |
| sessions | sessions_userId_idx | 112 kB | idx_sessions_user_pg | 112 kB |
| thesis_progress | idx_thesis_progress_audit | 16 kB | uq_thesis_progress_audit | 16 kB |
| system_settings | system_settings_pkey | 16 kB | system_settings_key_unique | 16 kB |
| question_bank_options | question_bank_options_questionId_order_key | 16 kB | idx_qbo_question | 16 kB |
| online_exam_sections | online_exam_sections_examId_order_key | 8192 bytes | idx_oe_sections_exam | 8192 bytes |
| applicant_submissions | applicant_submissions_trackingCode_key | 8192 bytes | idx_applicant_submissions_tracking | 8192 bytes |
| tuition_coefficients | uq_tuition_coeff_fin_term | 8192 bytes | idx_tuition_coeff_fin_term | 8192 bytes |

## ۳) bloat تخمینی ایندکس‌های بزرگ

_موردی یافت نشد._

## ۴) راهنمای تصمیم

- **نگه‌دار:** ایندکس‌های متصل به constraint، کلید یکتا/اصلی، یا ایندکس‌هایی که در دورهٔ مشاهدهٔ کافی اسکن شده‌اند.
- **حذف پس از تأیید:** فقط ایندکس‌های غیرقید‌دار، غیرتکراری و با `idx_scan=0` در بازهٔ مشاهدهٔ کافی، پس از بررسی Replica/گزارش‌ها و با `DROP INDEX CONCURRENTLY`.
- **نیازمند مشاهده:** ایندکس‌های بزرگ با `idx_scan=0` وقتی reset آماره اخیر است، یا جدول‌هایی که گزارش‌های دوره‌ای دارند.
- **بازسازی:** فقط در صورت bloat تأییدشده و با `REINDEX INDEX CONCURRENTLY` و کنترل فضای دیسک/Replication.

---
> این گزارش مبنای تصمیم است، نه مجوز حذف. حذف هر ایندکس باید جداگانه تأیید شود.
