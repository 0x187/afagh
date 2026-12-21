# گزارش فاز ۰ — وضعیت پایگاه‌داده آفاق

- **زمان:** 2026-12-21T07:04:39.281Z
- **پایگاه‌داده:** afagh_db
- **کاربر:** afagh
- **نسخه:** PostgreSQL 16.15 on x86_64-pc-linux-musl
- **نوع گزارش:** فقط‌خواندنی؛ هیچ نوشتنی در پایگاه‌داده انجام نشد.

## ۱) خلاصهٔ اجرایی

- ایندکس‌های INVALID: **0**
- ایندکس‌های بی‌استفاده (کاندید بررسی، نه حذف): **50**
- ایندکس‌های بزرگ با bloat تخمینی ≥ ۲۵٪: **0**
- Replication: **0** replica، حداکثر lag بایت **0**، lag ثانیه **0**

## ۲) جدول‌های بزرگ (۳۰ مورد نخست بر اساس حجم کل)

| schema | table | total | table | indexes | est_rows | live_rows | seq_scan | idx_scan |
|---|---|---|---|---|---|---|---|---|
| public | legacy_grades | 385 MB | 207 MB | 178 MB | 1084088 | 0 | 18 | 25 |
| public | student_ledger | 289 MB | 132 MB | 157 MB | 441534 | 0 | 19 | 27 |
| public | enrollments | 179 MB | 78 MB | 101 MB | 695892 | 0 | 90 | 52817 |
| public | students | 50 MB | 28 MB | 21 MB | 50898 | 0 | 91 | 263256 |
| public | users | 42 MB | 31 MB | 11 MB | 38895 | 0 | 72 | 67695 |
| public | student_term_states | 31 MB | 18 MB | 13 MB | 118699 | 0 | 18 | 9 |
| public | tuition_term_tariff | 27 MB | 11 MB | 16 MB | 32871 | 0 | 18 | 6 |
| public | audit_logs | 26 MB | 24 MB | 1576 kB | 69933 | 806 | 18 | 806 |
| public | course_offerings | 23 MB | 12 MB | 11 MB | 67553 | 0 | 64 | 339107 |
| public | legacy_moshgel_enrollments | 15 MB | 6208 kB | 8680 kB | 87552 | 0 | 18 | 0 |
| public | schedules | 12 MB | 6328 kB | 5800 kB | 64086 | 0 | 54 | 361 |
| public | legacy_financial_records | 12 MB | 9312 kB | 2688 kB | 34945 | 0 | 18 | 0 |
| public | online_exam_attempt_questions | 11 MB | 8728 kB | 2560 kB | 0 | 0 | 18 | 0 |
| pii_backups | users_backup_20261004 | 11 MB | 11 MB | 0 bytes | 37404 | 0 | 18 | 0 |
| pii_backups | students_backup_20261004 | 11 MB | 11 MB | 0 bytes | 48358 | 0 | 18 | 0 |
| public | notification_deliveries | 10 MB | 9680 kB | 1024 kB | 25542 | 905 | 24 | 0 |
| public | backup_ledger_desc_opening_20261116 | 9768 kB | 9728 kB | 0 bytes | 66181 | 0 | 18 | 0 |
| public | class_sessions | 8968 kB | 5880 kB | 3048 kB | 58789 | 0 | 21 | 235 |
| public | financial_clearances | 7520 kB | 4176 kB | 3304 kB | 37367 | 0 | 18 | 3 |
| public | offering_professors | 5952 kB | 2696 kB | 3224 kB | 29368 | 0 | 55 | 10864 |
| public | user_roles | 3976 kB | 1320 kB | 2624 kB | 37238 | 0 | 245 | 2456 |
| public | online_exam_attempts | 3928 kB | 744 kB | 3144 kB | 0 | 0 | 18 | 0 |
| public | courses | 3464 kB | 2456 kB | 968 kB | 6934 | 0 | 13867 | 344257 |
| public | recon_backup_14051_20261123 | 3368 kB | 3328 kB | 0 bytes | 24211 | 0 | 18 | 0 |
| public | recon_hov_identity_20261123 | 3312 kB | 3272 kB | 0 bytes | 42335 | 0 | 18 | 0 |
| pii_backups | course_offerings_enrcount_bak_20261008 | 2856 kB | 2824 kB | 0 bytes | 65284 | 0 | 18 | 0 |
| public | backup_class_sessions_14051_1792904107253 | 2600 kB | 2560 kB | 0 bytes | 22182 | 0 | 18 | 0 |
| public | backup_class_sessions_14051_1792903935474 | 2600 kB | 2560 kB | 0 bytes | 22182 | 0 | 18 | 0 |
| public | notifications | 2536 kB | 1720 kB | 776 kB | 8423 | 183 | 18 | 0 |
| public | enr_bak_14051_20261023b | 2400 kB | 2360 kB | 0 bytes | 20622 | 0 | 18 | 0 |

## ۳) ایندکس‌های INVALID

هیچ ایندکس INVALID یافت نشد.

## ۴) ایندکس‌های بی‌استفاده (کاندید بررسی)

| schema | table | index | size | idx_scan |
|---|---|---|---|---|
| public | legacy_grades | idx_legacy_grades_student | 53 MB | 0 |
| public | student_ledger | idx_student_ledger_ref_type | 23 MB | 0 |
| public | student_ledger | idx_ledger_uni_id | 14 MB | 0 |
| public | student_ledger | idx_student_ledger_receipt_no | 10 MB | 0 |
| public | enrollments | idx_enr_offering_pg | 8432 kB | 0 |
| public | student_ledger | idx_student_ledger_fin_term | 6528 kB | 0 |
| public | student_ledger | idx_student_ledger_deposit_type | 6176 kB | 0 |
| public | users | idx_users_nc_blind | 5392 kB | 0 |
| public | student_ledger | idx_ledger_uni_type | 5144 kB | 0 |
| public | student_term_states | idx_sts_term_student | 2632 kB | 0 |
| public | tuition_term_tariff | idx_tuition_term_tariff_lookup | 2416 kB | 0 |
| public | students | students_entryYear_idx | 2096 kB | 0 |
| public | online_exam_attempts | idx_oea_live | 2072 kB | 0 |
| public | course_offerings | idx_co_active_history | 1960 kB | 0 |
| public | students | students_status_idx | 1800 kB | 0 |
| public | students | idx_students_personId | 1384 kB | 0 |
| public | schedules | idx_schedules_room_type | 1008 kB | 0 |
| public | users | idx_users_personId | 664 kB | 0 |
| public | enrollments | idx_enr_pending_grade | 648 kB | 0 |
| public | course_offerings | idx_offerings_professor_term | 624 kB | 0 |
| public | online_exam_attempt_questions | idx_oeaq_attempt | 568 kB | 0 |
| public | online_exam_events | idx_oee_type_at | 552 kB | 0 |
| public | course_offerings | idx_course_offerings_edu_expert | 488 kB | 0 |
| public | offering_professors | idx_offering_prof_role | 480 kB | 0 |
| public | online_exam_events | idx_oee_attempt_at | 408 kB | 0 |
| public | online_exam_attempt_questions | idx_oeaq_exam_question | 360 kB | 0 |
| public | notifications | idx_notif_user_pg | 328 kB | 0 |
| public | sama_enr_14051 | sama_enr_14051_stno | 240 kB | 0 |
| public | notification_deliveries | idx_notif_deliv_uni | 224 kB | 0 |
| public | online_exam_attempts | idx_oea_student | 200 kB | 0 |
| public | sama_enr_14051 | sama_enr_14051_crs | 184 kB | 0 |
| public | courses | courses_degreeLevelId_idx | 176 kB | 0 |
| public | online_exam_attempts | idx_oea_exam_status | 136 kB | 0 |
| public | tuition_price_code_templates | idx_tuition_price_code_lookup | 128 kB | 0 |
| public | notifications | idx_notifications_uni | 120 kB | 0 |
| public | courses | courses_departmentId_idx | 112 kB | 0 |
| public | sessions | sessions_userId_idx | 112 kB | 0 |
| public | sessions | idx_sessions_user_pg | 112 kB | 0 |
| public | curriculum_versions | curriculum_versions_resolution_idx | 48 kB | 0 |
| public | tuition_rules | idx_tuition_rules_clinical | 40 kB | 0 |
| public | tuition_rules | idx_tuition_rules_faculty | 40 kB | 0 |
| public | tuition_rules | idx_tuition_rules_entry_term | 40 kB | 0 |
| public | tuition_rules | idx_tuition_rules_current_term | 40 kB | 0 |
| public | course_equivalences | idx_course_equivalences_b | 16 kB | 0 |
| public | enrollments | idx_enrollments_source_university | 16 kB | 0 |
| public | saham_institute_codes | idx_saham_inst_fac | 16 kB | 0 |
| public | departments | departments_headStaffId_idx | 16 kB | 0 |
| public | saham_value_maps | idx_saham_value_map_field | 16 kB | 0 |
| public | analytics_snapshots | idx_analytics_snapshots_type | 16 kB | 0 |
| public | persons | idx_persons_nc_blind | 16 kB | 0 |

> `idx_scan=0` دلیل کافی برای حذف نیست: ریست آماره، Replica، گزارش‌های دوره‌ای و کوئری‌های ad-hoc باید بررسی شوند.

## ۵) تخمین bloat ایندکس‌های بزرگ (غربالگری)

ایندکس بزرگی با bloat تخمینی ≥ ۲۵٪ یافت نشد.

## ۶) Replication

- replicas: 0
- max_lag_bytes: 0
- max_lag_seconds: 0

## ۷) آستانه‌های پیشنهادی برای فاز ۱

- `lock_timeout` مهاجرت: ۵ ثانیه (قابل تنظیم با ENV).
- `statement_timeout` مهاجرت: ۳۰ دقیقه (قابل تنظیم؛ برای backfillهای سنگین جداگانه).
- جدول بزرگ: بیش از ۱۰۰ هزار ردیف زنده یا بیش از ۱۰۰ مگابایت حجم کل.
- ایندکس بزرگ: بیش از ۱۰ مگابایت؛ bloat تخمینی ≥ ۲۵٪ فقط کاندید بررسی.
- Replication lag: آستانهٔ بایت ۶۴ مگابایت و ثانیه ۳۰ ثانیه؛ ۳ تلاش با مکث ۳۰ ثانیه‌ای.

---
> این گزارش فقط شاهد وضعیت است و جایگزین آزمون staging، تأیید کارفرما یا تصمیم حذف ایندکس نیست.
