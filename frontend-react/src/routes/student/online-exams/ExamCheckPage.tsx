import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { faDigits } from '@/lib/fa';
import { EXAM_TYPE_FA, examCheck, faDateTime, startAttempt } from '@/lib/online-exam-api';

// ═══ بررسی پیش از آزمون — port of student/online-exams/[id]/check ═══
// SEB is a warning, not a blocker (mobile students continue in this browser);
// only webcam consent blocks the start when the exam requires a webcam.

function isSebBrowser(): boolean {
  return /SafeExamBrowser/i.test(navigator.userAgent);
}

export function deviceHash(): string {
  const raw = [
    navigator.userAgent, navigator.language,
    `${window.screen.width}x${window.screen.height}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
  ].join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    h1 = Math.imul(h1 ^ raw.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ raw.charCodeAt(raw.length - 1 - i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).repeat(2);
}

export function ExamCheckPage() {
  const { id } = useParams();
  const examId = Number(id);
  const navigate = useNavigate();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cameraOk, setCameraOk] = useState<boolean | null>(null);
  const [consent, setConsent] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const q = useQuery({ queryKey: ['oe-check', examId], queryFn: () => examCheck(examId) });
  const info = q.data;
  const policy = info?.policy;

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const testCamera = async () => {
    setMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraOk(true);
    } catch {
      setCameraOk(false);
      setMsg('دسترسی به وب‌کم رد شد. در تنظیمات مرورگر اجازهٔ دوربین را فعال کنید.');
    }
  };

  const doStart = async () => {
    if (!info) return;
    if (info.activeAttemptId) {
      navigate(`/student/online-exams/attempt/${info.activeAttemptId}`);
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      const r = await startAttempt(examId);
      if (policy?.webcamRequired && consent) {
        sessionStorage.setItem(`afagh-exam-webcam-consent-${r.attemptId}`, deviceHash());
      }
      navigate(`/student/online-exams/attempt/${r.attemptId}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!info || !policy) {
    return <p className="rounded-md bg-rose-50 p-4 text-sm font-bold text-rose-800">{(q.error as Error)?.message ?? 'آزمون پیدا نشد.'}</p>;
  }

  const seb = isSebBrowser();
  const webcamBlocked = policy.webcamRequired && !consent;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card className="border-0 bg-gradient-to-l from-indigo-900 to-slate-900 text-white">
        <CardContent className="p-5">
          <h1 className="text-base font-black">🧪 {info.exam.title}</h1>
          <p className="mt-1 text-xs opacity-80">
            {info.exam.course} · {EXAM_TYPE_FA[info.exam.examType] ?? info.exam.examType}
            {' · '}{faDigits(info.exam.questionCount)} سؤال · جمع بارم {faDigits(info.exam.totalScore)}
            {' · '}{faDigits(info.exam.durationMinutes)} دقیقه
          </p>
          <p className="text-xs opacity-80">
            پنجره: {faDateTime(info.exam.startAt)} تا {faDateTime(info.exam.endAt)}
            {' · '}تلاش {faDigits(info.exam.attemptsUsed)} از {faDigits(info.exam.attemptsAllowed)}
          </p>
        </CardContent>
      </Card>

      {msg && <p className="rounded-md bg-rose-50 p-3 text-sm font-bold text-rose-800">{msg}</p>}
      {info.blockReason && (
        <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900">{info.blockReason}</p>
      )}

      <Card>
        <CardContent className="space-y-3 p-4 text-sm">
          <h2 className="text-sm font-black">بررسی شرایط برگزاری</h2>
          <ul className="space-y-2">
            <li>✅ اتصال و حساب کاربری شما بررسی شد.</li>
            {policy.requireSeb && (
              <li className={seb ? '' : 'font-bold text-amber-800'}>
                {seb
                  ? '✅ مرورگر امن (SEB) شناسایی شد.'
                  : '⚠️ این آزمون در حالت مرورگر امن (SEB) پیکربندی شده است. اگر روی موبایل هستید یا مرورگر امن در دسترس نیست، می‌توانید در همین مرورگر ادامه دهید؛ این مورد برای مراقب ثبت می‌شود.'}
              </li>
            )}
            {policy.blockInput && (
              <li>🔒 در طول آزمون، کپی/پیست و راست‌کلیک مسدود است و خروج از صفحه ثبت می‌شود.</li>
            )}
            {policy.fullscreenStrict && (
              <li>🖥️ آزمون در حالت تمام‌صفحه برگزار می‌شود.</li>
            )}
            {policy.webcamRequired && (
              <li>
                📷 وب‌کم اجباری است؛ هر {faDigits(policy.webcamIntervalSeconds)} ثانیه یک تصویر نظارتی ثبت می‌شود
                و پس از ۳۰ روز حذف می‌گردد.
              </li>
            )}
          </ul>

          {policy.requireSeb && !seb && (
            <div className="flex flex-wrap gap-2">
              <a
                className="rounded-md bg-indigo-700 px-3 py-2 text-xs font-black text-white"
                href={`/api/v2/exam/seb-config?exam=${examId}`}
                download
              >
                دانلود فایل پیکربندی SEB
              </a>
              <span className="self-center text-xs text-muted-foreground">
                پس از نصب Safe Exam Browser، فایل را باز کنید تا آزمون در مرورگر امن اجرا شود.
              </span>
            </div>
          )}

          {policy.webcamRequired && (
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <video ref={videoRef} muted playsInline
                  className="h-28 w-40 rounded-md bg-slate-900 object-cover" />
                <div className="space-y-1">
                  <Button variant="outline" size="sm" onClick={() => void testCamera()}>
                    آزمایش وب‌کم
                  </Button>
                  {cameraOk === true && <p className="text-xs font-bold text-emerald-700">✅ وب‌کم آماده است.</p>}
                  {cameraOk === false && <p className="text-xs font-bold text-rose-700">❌ وب‌کم در دسترس نیست.</p>}
                </div>
              </div>
              <label className="flex items-start gap-2 text-xs font-bold">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                رضایت می‌دهم در طول آزمون، تصاویر نظارتی وب‌کم من ثبت و نزد آموزش نگهداری شود (حذف پس از ۳۰ روز).
              </label>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button disabled={busy || !info.canStart || webcamBlocked} onClick={() => void doStart()}>
              {info.activeAttemptId ? 'ادامهٔ آزمون' : 'شروع آزمون'}
            </Button>
            <Button variant="outline" asChild>
              <Link to="/student/online-exams">بازگشت</Link>
            </Button>
          </div>
          {webcamBlocked && (
            <p className="text-xs font-bold text-amber-800">برای شروع، رضایت‌نامهٔ وب‌کم را تأیید کنید.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
