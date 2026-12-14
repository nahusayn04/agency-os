import { getTodayVisitsCount } from "@/lib/visits/data";
import { requireRole } from "@/lib/auth/session";
import { getTodayCallsCount } from "@/lib/crm/today-calls";
import { getRoleDisplayName } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWeekStartDateString } from "@/lib/performance/week";
import { getFounderCommitmentForWeek } from "@/lib/founder-commitment/actions";
import { buildCashflowKpis, getCashflowSummary } from "@/lib/cashflow/summary";
import { WeeklyCommitmentCard } from "@/components/dashboard/weekly-commitment-card";
import { FadeIn } from "@/components/dashboard/fade-in";
import { AttendanceCard } from "@/components/dashboard/attendance-card";
import { FlashTaskCard } from "@/components/dashboard/flash-task-card";
import { getTodayDateString } from "@/lib/auth/attendance";
import { getFineAmount, closeStaleShiftSession } from "@/lib/services/strike-fine-engine";
import { getGlobalOffDayInfo } from "@/lib/services/attendance-settings";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";
import { buildKpis, getOverviewData } from "@/lib/dashboard/overview";

export default async function FounderDashboardPage() {
  const profile = await requireRole("super_admin");
  const [todayCalls, todayVisits] = await Promise.all([
    getTodayCallsCount(profile.id),
    getTodayVisitsCount(profile.id),
  ]);

  // Writes to the DB (auto-checkout for stale sessions) — must finish
  // before we read is_checked_in below, so this stays sequential.
  await closeStaleShiftSession(profile.id);

  const weekStart = getWeekStartDateString();
  const today = getTodayDateString();

  const supabase = createClient();
  const admin = createAdminClient();

  // All of these are independent of each other — fetch them in parallel
  // instead of one-by-one. This is the main perf fix for this page.
  const overviewPromise = getOverviewData(supabase, profile.id);

  const [
    commitment,
    cashflow,
    userRowResult,
    todayAttendanceResult,
    teamMembersResult,
    pendingTasksResult,
    totalLeadsResult,
    activeLeadsResult,
    dealsClosedResult,
    wonLeadsResult,
    lostDealsResult,
    myFinesResult,
    activeStrikeCountResult,
    orgFinesResult,
    fineAmount,
    offDayInfo,
    coldCallTasksResult,
    myFlashTaskResult,
  ] = await Promise.all([
    getFounderCommitmentForWeek(weekStart),
    getCashflowSummary(supabase),
    admin
      .from("users")
      .select("is_checked_in, last_checkin_at, shift_start, shift_end, checkout_report_pending")
      .eq("id", profile.id)
      .single(),
    admin
      .from("attendance")
      .select("id, checkout_time")
      .eq("user_id", profile.id)
      .eq("date", today)
      .maybeSingle(),
    supabase
      .from("users")
      .select("id, name, email, role")
      .in("role", ["member", "admin"])
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("tasks")
      .select("*", { count: "exact", head: true })
      .not("status", "in", '("completed","approved")'),
    supabase.from("leads").select("*", { count: "exact", head: true }).is("deleted_at", null),
    supabase
      .from("leads")
      .select("*", { count: "exact", head: true })
      .is("deleted_at", null)
      .not("stage", "in", '("deal_won","deal_lost")'),
    supabase.from("leads").select("*", { count: "exact", head: true }).is("deleted_at", null).eq("stage", "deal_won"),
    supabase.from("leads").select("deal_value").is("deleted_at", null).eq("stage", "deal_won"),
    supabase.from("leads").select("*", { count: "exact", head: true }).is("deleted_at", null).eq("stage", "deal_lost"),
    admin
      .from("fines")
      .select("id, amount, status, deadline, proof_url, payment_comment")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false }),
    admin
      .from("strikes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id)
      .eq("is_removed", false)
      .is("fine_id", null),
    admin.from("fines").select("id, status"),
    getFineAmount(),
    getGlobalOffDayInfo(today),
    supabase
      .from("tasks")
      .select("assigned_to, status, mandatory_target_count, mandatory_actual_count")
      .eq("is_mandatory", true)
      .eq("mandatory_type", "cold_calls")
      .eq("mandatory_date", today),
    supabase
      .from("tasks")
      .select("id, title, description, status, flash_duration_hours, deadline")
      .eq("assigned_to", profile.id)
      .eq("is_flash_task", true)
      .in("status", ["pending", "in_progress"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const userRow = userRowResult.data;
  const isCheckedIn = userRow?.is_checked_in ?? false;
  const reportPending = userRow?.checkout_report_pending ?? false;
  const lastCheckinAt = userRow?.last_checkin_at ?? null;

  const todayAttendance = todayAttendanceResult.data;
  // "Marked for today" should only show once checkout has actually
  // happened — a row simply existing isn't enough (an absent-marked row
  // also exists with "date = today", but its checkout_time is null).
  const checkedOutToday = !isCheckedIn && !!todayAttendance?.checkout_time;

  const teamMembers = teamMembersResult.data;
  const pendingTasks = pendingTasksResult.count;
  const totalLeads = totalLeadsResult.count;
  const activeLeads = activeLeadsResult.count;
  const dealsClosed = dealsClosedResult.count;
  const wonLeads = wonLeadsResult.data;
  const revenueGenerated = (wonLeads ?? []).reduce((sum, lead) => sum + (lead.deal_value ?? 0), 0);
  const lostDeals = lostDealsResult.count;

  const myFines = myFinesResult.data;
  const activeStrikeCount = activeStrikeCountResult.count;
  const pendingFineCount = (myFines ?? []).filter(
    (f) => f.status === "pending" || f.status === "submitted"
  ).length;

  const myFlashTask = myFlashTaskResult.data;

  // For the Total Fines card — data for the whole team/org (not just your own).
  const orgFines = orgFinesResult.data;
  const orgFineCount = (orgFines ?? []).length;
  const orgPendingFineCount = (orgFines ?? []).filter(
    (f) => f.status === "pending" || f.status === "submitted"
  ).length;

  const coldCallTasks = coldCallTasksResult.data ?? [];
  const memberNameMap = new Map((teamMembers ?? []).map((m) => [m.id, m.name]));
  const coldCallSubmittedCount = coldCallTasks.filter(
    (t) => !["pending", "in_progress", "paused", "revision_required"].includes(t.status)
  ).length;
  const coldCallPending = coldCallTasks.filter((t) =>
    ["pending", "in_progress", "paused", "revision_required"].includes(t.status)
  );

  const overview = await overviewPromise;
  const kpis = buildKpis({
    totalLeads: totalLeads ?? 0,
    activeLeads: activeLeads ?? 0,
    dealsClosed: dealsClosed ?? 0,
    lostDeals: lostDeals ?? 0,
    revenue: revenueGenerated,
    coldCalls: {
      value: coldCallSubmittedCount,
      suffix: ` / ${coldCallTasks.length}`,
      hint: coldCallPending.length
        ? `Pending: ${coldCallPending.map((t) => memberNameMap.get(t.assigned_to) ?? "?").join(", ")}`
        : "Submitted today",
    },
    pendingTasks: pendingTasks ?? 0,
    totalFines: orgFineCount,
    pendingFines: orgPendingFineCount,
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {getRoleDisplayName("super_admin")} Dashboard
        </h1>
        <p className="text-muted-foreground">Welcome, {profile.name}</p>
      </div>

      <DashboardOverview
        data={overview}
        kpis={kpis}
        quickActions={[]}
        todayCalls={todayCalls}
        todayVisits={todayVisits}
        canImport
        canCreateTask
        cashflow={cashflow ? { kpis: buildCashflowKpis(cashflow), months: cashflow.months } : undefined}
        flashTask={myFlashTask ? <FlashTaskCard task={myFlashTask} /> : undefined}
        checkIn={
          <AttendanceCard
              isCheckedIn={isCheckedIn}
              offDayReason={offDayInfo.reason}
              lastCheckinAt={lastCheckinAt}
              shiftStart={userRow?.shift_start ?? null}
              shiftEnd={userRow?.shift_end ?? null}
              checkedOutToday={checkedOutToday}
              reportPending={reportPending}
              activeStrikeCount={activeStrikeCount ?? 0}
              pendingFineCount={pendingFineCount}
              fineAmount={fineAmount}
            />
        }
      />

      <FadeIn delay={0.2}>
        <WeeklyCommitmentCard weekStart={weekStart} initialText={commitment?.commitment_text ?? ""} />
      </FadeIn>
    </div>
  );
}