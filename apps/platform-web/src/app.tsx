import { useEffect, useState } from "react";
import { Link, Redirect, Route, Router, Switch, useLocation } from "wouter";
import {
  BriefcaseBusiness, Building2, CalendarCheck2, CalendarDays, CircleDollarSign,
  CircleHelp, Clock, ClipboardList, FileText, MapPin, PackageCheck, ShieldCheck,
  UserRound, UserRoundX, UsersRound, WalletCards,
} from "lucide-react";
import { WorkspaceLayout, PageHeading } from "./components/workspace-layout";
import { ErrorState, LoadingState, SetupState } from "./components/ui";
import { api } from "./lib/api";
import { SessionProvider, useSession } from "./lib/session";
import { canViewBilling, titleCase, type PaymentPage, type Subscription } from "./lib/types";
import { LoginPage, SetPasswordPage } from "./pages/login";
import { Overview } from "./pages/overview";
import { PaymentsPage } from "./pages/payments";
import { SubscriptionPage } from "./pages/subscription";
import { EmployeesPage } from "./modules/core/pages/employees";
import { AddEmployeePage } from "./modules/core/pages/add-employee";
import { CompanySetupImportPage } from "./modules/core/pages/company-setup-import";
import { DepartmentsPage } from "./modules/core/pages/departments";
import { AttendancePage } from "./modules/attendance/pages/attendance";
import { WorkSchedulePage } from "./modules/attendance/pages/work-schedule";
import { AttendancePoliciesPage } from "./modules/attendance/pages/attendance-policies";
import { LeavePage } from "./modules/leave/pages/leave";
import { PayrollPage } from "./modules/payroll/pages/payroll";
import { TeamUsersPage } from "./pages/team-users";
import { DesignationsPage } from "./modules/core/pages/designations";
import { LocationsPage } from "./modules/core/pages/locations";
import { ReportingStructurePage } from "./modules/core/pages/reporting-structure";
import { MyOnboardingPage, OnboardingPage } from "./modules/core/pages/onboarding";
import { OffboardingPage } from "./modules/core/pages/offboarding";
import { AttendanceCorrectionsPage } from "./modules/attendance/pages/attendance-corrections";
import { MyAttendancePage, TeamAttendancePage } from "./modules/attendance/pages/attendance-self-service";
import { AttendanceRequestsPage } from "./modules/attendance/pages/attendance-requests";
import { AttendanceProcessingPage } from "./modules/attendance/pages/attendance-processing";
import { LeavePoliciesPage } from "./modules/leave/pages/leave-policies";
import { MyLeavePage } from "./modules/leave/pages/my-leave";
import { LeaveCalendarPage } from "./modules/leave/pages/leave-calendar";
import { PayrollSetupPage } from "./modules/payroll/pages/payroll-setup";
import { SalaryComponentsPage } from "./modules/payroll/pages/salary-components";
import { SalaryComponentMasterPage } from "./modules/payroll/pages/salary-component-master";
import { SalaryStructuresPage } from "./modules/payroll/pages/salary-structures";
import { BandsPage, BusinessUnitsPage, CostCentersPage, DocumentTypesPage, GradesPage, JobFamiliesPage, ReportingTypesPage } from "./modules/core/pages/organisation-masters";
import { EmployeeHomePage } from "./modules/core/pages/employee-home";
import { ManagerDashboard } from "./modules/core/components/manager-dashboard";
import { HrAdminDashboard } from "./modules/core/components/hr-admin-dashboard";
import { SalaryDetailsPage } from "./modules/payroll/pages/salary-details";
import { MyPayslipsPage } from "./modules/payroll/pages/my-payslips";
import { TaxDeclarationReviewPage, TaxDeclarationsPage } from "./modules/payroll/pages/tax-declarations";
import { MyLettersPage } from "./modules/core/pages/my-letters";
import { NotificationsPage } from "./modules/core/pages/notifications";
import { ManagerApprovalsPage } from "./modules/core/pages/manager-approvals";
import { UploadPage } from "./modules/core/pages/upload";
import { CoreImportPage } from "./modules/core/pages/core-import";
import { ReportsPage } from "./pages/reports";
import { RecruitmentPage } from "./pages/recruitment";
import { ReferenceMastersPage } from "./modules/core/pages/reference-masters";
import { ApprovalWorkflowsPage } from "./modules/core/pages/approval-workflows";
import { OrganisationFeaturesPage } from "./pages/organisation-features";
import { ProfilePage } from "./pages/profile-page";
import { SettingsMorePage, type Service } from "./pages/settings-more";
import { ManageAccountPage } from "./pages/manage-account";
import { GettingStartedPage, GoLiveCheckPage, SetupCompletionGate } from "./pages/setup-journey";
import { CompanySetupFlowPage } from "./pages/company-setup/page";
import * as owner from "./pages/owner-admin";
import { OwnerAdminShell } from "./pages/owner-admin/owner-admin-shell";
import {

  AssetTypesPage, DocumentChecklistsPage, EducationLevelsPage, EmployeeCategoriesPage,
  InstitutionsPage, QualificationsPage, RelationshipTypesPage, SeparationReasonsPage,
  SkillsPage, SpecializationsPage,
} from "./modules/core/pages/employee-setup-masters";

const ownerPages: Record<string, () => React.JSX.Element> = {
  "/owner-admin": owner.OwnerAdminOverview,
  "/owner-admin/tenants": owner.OwnerAdminTenants,
  "/owner-admin/plans": owner.OwnerAdminPlans,
  "/owner-admin/support-access": owner.OwnerAdminSupportAccess,
  "/owner-admin/pay-cycle-masters": owner.OwnerAdminPayCycleMasters,
  "/owner-admin/salary-masters": owner.OwnerAdminSalaryMasters,
  "/owner-admin/statutory-rules": owner.OwnerAdminStatutoryRules,
  "/owner-admin/geography": owner.OwnerAdminGeography,
  "/owner-admin/calendars": owner.OwnerAdminHolidayTemplates,
  "/owner-admin/theme": owner.OwnerAdminTheme,
  "/owner-admin/audit-log": owner.OwnerAdminAuditLog,
  "/owner-admin/releases": owner.OwnerAdminReleases,
};

function RestrictedPage() {
  return <section className="state-panel"><h2>This page isn’t available for your role.</h2><p>Contact your workspace owner if you need access.</p></section>;
}

function PortalContent() {
  const session = useSession();
  const [location] = useLocation();
  const [data, setData] = useState<{ subscription: Subscription; payments: PaymentPage } | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const billing = canViewBilling(session.user);
  const activeRole = session.user?.activeRoleCode ?? session.user?.role;
  const isHrAdmin = activeRole === "hr_admin";
  const can = (...codes: string[]) => codes.some((code) => session.user?.permissionCodes?.includes(code));
  const enabled = (moduleCode: string) => session.user?.enabledModules?.includes(moduleCode) ?? false;
  const canModule = (moduleCode: string, ...codes: string[]) => enabled(moduleCode) && can(...codes);
  const canViewMySpace = activeRole === "employee" || session.user?.accessProfileAssigned === true;
  // Only the workspace owner acting as Super Admin can finish every setup step.
  const mustFinishSetup = session.user?.role === "owner" && (activeRole === "owner" || activeRole === "super_admin") && can("hrms.masters.view");
  const canViewOrganization = activeRole !== "employee" && canModule("hrms_core", "hrms.employees.view");
  const settingsService = (
    service: Omit<Service, "href" | "unavailableReason"> & { path?: string },
    available: boolean,
    reason: string,
  ): Service => {
    const { path, ...details } = service;
    return {
      ...details,
      ...(available && path ? { href: path } : { unavailableReason: reason }),
    };
  };
  const settingsServices: Service[] = [
    settingsService({ id: "accounts", title: "Manage Accounts", description: "Users & roles", category: "Admin", icon: UsersRound, path: "/settings/account" }, session.user?.role === "owner" && can("hrms.masters.view"), "Only workspace owners with company setup access can manage accounts."),
    settingsService({ id: "company-setup", title: "Company setup", description: "Guided company, payroll, and compliance steps", category: "Admin", icon: Building2, path: "/company-setup" }, can("hrms.masters.view"), "Company setup is not available to your role."),
    settingsService({ id: "go-live-check", title: "Go-live check", description: "Verify setup records before the first payroll", category: "Pay", icon: ShieldCheck, path: "/go-live-check" }, can("hrms.masters.view"), "Go-live checks are not available to your role."),
    settingsService({ id: "onboarding", title: "Onboarding", description: "Checklists & new hire setup", category: "People", icon: ClipboardList, path: "/onboarding" }, can("hrms.onboarding.manage"), "Onboarding management is not available to your role."),
    settingsService({ id: "employee-information", title: "Employee Information", description: "Forms & employee records", category: "People", icon: UserRound, path: "/employees" }, can("hrms.employees.view"), "Employee records are not available to your role."),
    settingsService({ id: "leave", title: "Leave Tracker", description: "Policies & leave types", category: "Time", icon: CalendarDays, path: "/leave-policies" }, canModule("leave", "hrms.leave.manage"), "Leave management is unavailable or not enabled for your role."),
    settingsService({ id: "attendance", title: "Attendance", description: "Rules & attendance tracking", category: "Time", icon: CalendarCheck2, path: "/attendance-policies" }, canModule("attendance", "hrms.attendance.manage"), "Attendance management is unavailable or not enabled for your role."),
    settingsService({ id: "shifts", title: "Shifts", description: "Work schedules", category: "Time", icon: Clock, path: "/work-schedule" }, canModule("attendance", "hrms.attendance.manage"), "Work schedules are unavailable or not enabled for your role."),
    settingsService({ id: "time-tracker", title: "Time Tracker", description: "Projects & time logs", category: "Time", icon: Clock }, false, "Time tracking is not implemented in this workspace yet."),
    settingsService({ id: "performance", title: "Performance", description: "Reviews & goals", category: "Talent", icon: BriefcaseBusiness }, false, "Performance management is not implemented in this workspace yet."),
    settingsService({ id: "files", title: "Files", description: "Document types & checklists", category: "Admin", icon: FileText, path: "/masters/document-types" }, can("hrms.masters.view"), "Document setup is not available to your role."),
    settingsService({ id: "employee-engagement", title: "Employee Engagement", description: "Surveys & engagement", category: "People", icon: CircleHelp }, false, "Employee engagement is not implemented in this workspace yet."),
    settingsService({ id: "hr-letters", title: "HR Letters", description: "Templates & employee letters", category: "People", icon: FileText }, false, "HR letter template management is not available yet."),
    settingsService({ id: "travel", title: "Travel", description: "Travel requests", category: "Time", icon: MapPin }, false, "Travel management is not implemented in this workspace yet."),
    settingsService({ id: "tasks", title: "Tasks", description: "Workflows & assignments", category: "Admin", icon: ClipboardList }, false, "Task management is not implemented in this workspace yet."),
    settingsService({ id: "compensation", title: "Compensation", description: "Salary templates", category: "Pay", icon: CircleDollarSign, path: "/payroll/salary-structures" }, canModule("payroll", "hrms.payroll.setup"), "Salary template setup is unavailable or not enabled for your role."),
    settingsService({ id: "offboarding", title: "Offboarding", description: "Employee exit process", category: "People", icon: UserRoundX, path: "/offboarding" }, can("hrms.offboarding.view", "hrms.offboarding.manage"), "Offboarding is not available to your role."),
    settingsService({ id: "benefits", title: "Benefits", description: "Benefit plans", category: "Admin", icon: PackageCheck }, false, "Benefits management is not implemented in this workspace yet."),
    settingsService({ id: "recruitment", title: "Recruitment", description: "Job pipeline", category: "Talent", icon: BriefcaseBusiness, path: "/recruitment" }, canModule("recruitment", "hrms.recruitment.view"), "Recruitment is unavailable or not enabled for your role."),
    settingsService({ id: "payroll", title: "Payroll", description: "Payroll runs", category: "Pay", icon: WalletCards, path: "/payroll" }, canModule("payroll", "hrms.payroll.view"), "Payroll is unavailable or not enabled for your role."),
  ];
  useEffect(() => {
    setData(null); setError("");
    if (session.state !== "signed_in" || !billing) return;
    const controller = new AbortController();
    Promise.all([
      api<Subscription>("/portal/subscription", { signal: controller.signal }),
      api<PaymentPage>("/portal/payments?limit=1", { signal: controller.signal }),
    ]).then(([subscription, payments]) => {
      if (!controller.signal.aborted) setData({ subscription, payments });
    }).catch((problem) => { if (!controller.signal.aborted) setError(problem.message); });
    return () => controller.abort();
  }, [session.state, session.user?.id, session.user?.activeRoleCode, billing, reload]);

  if (location === "/set-password") return <SetPasswordPage />;
  if (session.state === "loading") return <LoadingState />;
  if (location === "/login") return session.state === "signed_in" ? <Redirect to="/" /> : <LoginPage />;
  if (session.state === "setup") return <><PageHeading title="Your ZefoHR workspace" description="A clear view of your people operations, all in one place." /><SetupState retry={() => void session.reload()} /></>;
  if (session.state === "error") return <ErrorState message={session.error} retry={() => void session.reload()} />;
  if (session.state === "signed_out" || !session.user) return <LoginPage />;
  if (session.user.role === "platform_admin") {
    if (session.user.tenantId !== null) return <RestrictedPage />;
    if (location === "/") return <Redirect to="/owner-admin" />;
    if (location === "/owner-admin/system-settings") return <Redirect to="/owner-admin/pay-cycle-masters" />;
    const OwnerPage = ownerPages[location];
    if (OwnerPage) return <OwnerAdminShell user={session.user}><OwnerPage /></OwnerAdminShell>;
  }
  if (location.startsWith("/owner-admin")) return <RestrictedPage />;
  if (location === "/profile") return <ProfilePage />;
  if (location === "/my-space") return canViewMySpace
    ? <EmployeeHomePage canPunch={can("hrms.attendance.punch")} />
    : <RestrictedPage />;
  if (location === "/organization") return canViewOrganization
    ? mustFinishSetup
      ? <SetupCompletionGate><HrAdminDashboard user={session.user} subscription={data?.subscription ?? null} /></SetupCompletionGate>
      : <HrAdminDashboard user={session.user} subscription={data?.subscription ?? null} />
    : <RestrictedPage />;
  if (!billing && !(session.user.permissionCodes?.length) && !["employee", "manager", "platform_admin"].includes(session.user.role)) return <><PageHeading title={`Welcome, ${session.user.fullName.split(" ")[0]}`} description="Your ZefoHR workspace" /><section className="panel"><h2>Your workspace</h2><p>For account or service questions, please contact your HR administrator.</p></section></>;
  if (billing && error) return <ErrorState message={error} retry={() => setReload((n) => n + 1)} />;
  if (billing && !data) return <LoadingState />;
  return <Switch key={session.user?.activeRoleCode ?? "no-active-role"}>
    <Route path="/settings/more">
      <SettingsMorePage
        services={settingsServices}
        workspaceName={session.user.workspaceName || "Your workspace"}
        fullName={session.user.fullName}
        role={session.user.availableRoles?.find((item) => item.code === session.user?.activeRoleCode)?.name ?? titleCase(session.user.role)}
        licenseUsage={data?.subscription
          ? { activeUsers: data.subscription.active_users, userLimit: data.subscription.user_limit }
          : undefined}
        setupHref={can("hrms.masters.view") ? "/getting-started" : undefined}
      />
    </Route>
    <Route path="/getting-started">{can("hrms.masters.view") ? <GettingStartedPage /> : <RestrictedPage />}</Route>
    <Route path="/company-setup">{can("hrms.masters.view") ? <CompanySetupFlowPage /> : <RestrictedPage />}</Route>
    <Route path="/go-live-check">{can("hrms.masters.view") ? <GoLiveCheckPage /> : <RestrictedPage />}</Route>
    <Route path="/settings/account/*?">
      {can("hrms.masters.view") ? <ManageAccountPage canManageUsers={session.user.role === "owner"} canViewSubscription={billing} /> : <RestrictedPage />}
    </Route>
    <Route path="/masters/companies"><Redirect to="/settings/account" /></Route>
    <Route path="/organisations/features">{session.user.role === "platform_admin" ? <OrganisationFeaturesPage /> : <RestrictedPage />}</Route>
    <Route path="/employees/new">{can("hrms.employees.create") ? <AddEmployeePage /> : <RestrictedPage />}</Route>
    <Route path="/employees">{can("hrms.employees.view") ? <EmployeesPage /> : <RestrictedPage />}</Route>
    <Route path="/company-setup-import">{can("hrms.masters.view")&&can("hrms.masters.import")&&can("hrms.masters.create") ? <CompanySetupImportPage /> : <RestrictedPage />}</Route>
    <Route path="/employee-details">{can("hrms.employees.view") ? <EmployeesPage detailsMode /> : <RestrictedPage />}</Route>
    <Route path="/onboarding">{can("hrms.onboarding.manage") ? <OnboardingPage /> : <RestrictedPage />}</Route>
    <Route path="/offboarding">{can("hrms.offboarding.view", "hrms.offboarding.manage") ? <OffboardingPage /> : <RestrictedPage />}</Route>
    <Route path="/my-onboarding">{can("hrms.onboarding.view") && (session.user.role === "employee" || session.user.accessProfileAssigned) ? <MyOnboardingPage /> : <RestrictedPage />}</Route>
    <Route path="/my-letters">{session.user.role === "employee" && can("hrms.employee_details.view") ? <MyLettersPage /> : <RestrictedPage />}</Route>
    <Route path="/notifications">{can("hrms.employee_details.view","hrms.attendance.view","hrms.leave.view","hrms.payroll.self_view") ? <NotificationsPage /> : <RestrictedPage />}</Route>
    <Route path="/manager-approvals">{(enabled("leave")&&can("hrms.leave.approve"))||(enabled("attendance")&&can("hrms.attendance.approve")) ? <ManagerApprovalsPage /> : <RestrictedPage />}</Route>
    <Route path="/departments">{can("hrms.masters.view") ? <DepartmentsPage /> : <RestrictedPage />}</Route>
    <Route path="/designations">{can("hrms.masters.view") ? <DesignationsPage /> : <RestrictedPage />}</Route>
    <Route path="/locations">{can("hrms.masters.view") ? <LocationsPage /> : <RestrictedPage />}</Route>
    <Route path="/imports/departments">{can("hrms.masters.view")&&can("hrms.masters.import")&&can("hrms.masters.create") ? <CoreImportPage kind="departments" /> : <RestrictedPage />}</Route>
    <Route path="/imports/designations">{can("hrms.masters.view")&&can("hrms.masters.import")&&can("hrms.masters.create") ? <CoreImportPage kind="designations" /> : <RestrictedPage />}</Route>
    <Route path="/imports/locations">{can("hrms.masters.view")&&can("hrms.masters.import")&&can("hrms.masters.create") ? <CoreImportPage kind="locations" /> : <RestrictedPage />}</Route>
    <Route path="/reporting-structure">{can("hrms.masters.view") ? <ReportingStructurePage /> : <RestrictedPage />}</Route>
    <Route path="/team/access">{session.user.role === "owner" ? <TeamUsersPage initialTab="roles" /> : <RestrictedPage />}</Route>
    <Route path="/team">{session.user.role === "owner" ? <TeamUsersPage /> : <RestrictedPage />}</Route>
    <Route path="/attendance">{canModule("attendance","hrms.attendance.manage") ? <AttendancePage /> : <RestrictedPage />}</Route>
    <Route path="/team-attendance">{canModule("attendance","hrms.attendance.view") && (session.user.role === "manager" || can("hrms.attendance.manage")) ? <TeamAttendancePage /> : <RestrictedPage />}</Route>
    <Route path="/my-attendance">{canModule("attendance","hrms.attendance.view") && (session.user.role === "employee" || session.user.accessProfileAssigned) ? <MyAttendancePage /> : <RestrictedPage />}</Route>
    <Route path="/attendance-corrections">{canModule("attendance","hrms.attendance.approve") ? <AttendanceCorrectionsPage /> : <RestrictedPage />}</Route>
    <Route path="/attendance-requests">{canModule("attendance","hrms.attendance.correct","hrms.attendance.approve") ? <AttendanceRequestsPage /> : <RestrictedPage />}</Route>
    <Route path="/attendance-processing">{canModule("attendance","hrms.attendance.manage") ? <AttendanceProcessingPage /> : <RestrictedPage />}</Route>
    <Route path="/work-schedule">{canModule("attendance","hrms.attendance.manage") ? <WorkSchedulePage /> : <RestrictedPage />}</Route>
    <Route path="/attendance-policies">{canModule("attendance","hrms.attendance.manage") ? <AttendancePoliciesPage /> : <RestrictedPage />}</Route>
    <Route path="/leave">{canModule("leave","hrms.leave.manage") ? <LeavePage /> : <RestrictedPage />}</Route>
    <Route path="/my-leave">{canModule("leave","hrms.leave.request","hrms.leave.view") && (["employee","manager"].includes(session.user.role) || session.user.accessProfileAssigned) ? <MyLeavePage /> : <RestrictedPage />}</Route>
    <Route path="/team-leave">{canModule("leave","hrms.leave.approve","hrms.leave.manage") ? <LeaveCalendarPage /> : <RestrictedPage />}</Route>
    <Route path="/leave-policies">{canModule("leave","hrms.leave.manage") ? <LeavePoliciesPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll">{canModule("payroll","hrms.payroll.view") ? <PayrollPage /> : <RestrictedPage />}</Route>
    <Route path="/my-payslips">{canModule("payroll","hrms.payroll.self_view") ? <MyPayslipsPage /> : <RestrictedPage />}</Route>
    <Route path="/my-tax-declarations">{canModule("payroll","hrms.payroll.self_view") ? <TaxDeclarationsPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll/tax-declarations-review">{canModule("payroll","hrms.payroll.setup") ? <TaxDeclarationReviewPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll-settings">{canModule("payroll","hrms.payroll.setup") ? <PayrollSetupPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll/salary-components">{canModule("payroll","hrms.payroll.setup") ? <SalaryComponentsPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll/salary-components/new">{canModule("payroll","hrms.payroll.setup") ? <SalaryComponentMasterPage /> : <RestrictedPage />}</Route>
    <Route path="/payroll/salary-components/:componentId">{(params) => canModule("payroll","hrms.payroll.setup")
      ? <SalaryComponentMasterPage componentId={params.componentId} />
      : <RestrictedPage />}</Route>
    <Route path="/payroll/salary-structures">{canModule("payroll","hrms.payroll.setup") ? <SalaryStructuresPage key="list" /> : <RestrictedPage />}</Route>
    <Route path="/payroll/salary-structures/:templateId">{(params) => canModule("payroll","hrms.payroll.setup")
      ? <SalaryStructuresPage key={params.templateId} templateId={params.templateId} />
      : <RestrictedPage />}</Route>
    <Route path="/salary-details">{canModule("payroll","hrms.payroll.salary_details") ? <SalaryDetailsPage /> : <RestrictedPage />}</Route>
    <Route path="/upload">{can("hrms.employees.create") ? <UploadPage /> : <RestrictedPage />}</Route>
    <Route path="/reports">{can("hrms.employees.view") ? <ReportsPage /> : <RestrictedPage />}</Route>
    <Route path="/recruitment">{canModule("recruitment","hrms.recruitment.view") ? <RecruitmentPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/reporting-types">{can("hrms.masters.view") ? <ReportingTypesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/business-units">{can("hrms.masters.view") ? <BusinessUnitsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/job-families">{can("hrms.masters.view") ? <JobFamiliesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/grades">{can("hrms.masters.view") ? <GradesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/bands">{can("hrms.masters.view") ? <BandsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/cost-centers">{can("hrms.masters.view") ? <CostCentersPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/document-types">{can("hrms.masters.view") ? <DocumentTypesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/document-checklists">{can("hrms.masters.view") ? <DocumentChecklistsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/employee-categories">{can("hrms.masters.view") ? <EmployeeCategoriesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/education-levels">{can("hrms.masters.view") ? <EducationLevelsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/qualifications">{can("hrms.masters.view") ? <QualificationsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/specializations">{can("hrms.masters.view") ? <SpecializationsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/institutions">{can("hrms.masters.view") ? <InstitutionsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/skills">{can("hrms.masters.view") ? <SkillsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/relationship-types">{can("hrms.masters.view") ? <RelationshipTypesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/separation-reasons">{can("hrms.masters.view") ? <SeparationReasonsPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/asset-types">{can("hrms.masters.view") ? <AssetTypesPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/reference-data/banks">{can("hrms.masters.view")||can("hrms.payroll.setup") ? <ReferenceMastersPage initialKind="banks" payrollAccess={can("hrms.payroll.setup")} /> : <RestrictedPage />}</Route>
    <Route path="/masters/reference-data">{can("hrms.masters.view") ? <ReferenceMastersPage /> : <RestrictedPage />}</Route>
    <Route path="/masters/approval-workflows">{can("hrms.masters.view") ? <ApprovalWorkflowsPage /> : <RestrictedPage />}</Route>
    <Route path="/payments">{billing ? <PaymentsPage /> : <RestrictedPage />}</Route>
    <Route path="/subscription">{billing && data ? <SubscriptionPage subscription={data.subscription} /> : <RestrictedPage />}</Route>
    <Route path="/">
      {activeRole === "employee" ? <Redirect to="/my-space" />
        : activeRole === "manager" ? <ManagerDashboard user={session.user} />
          : isHrAdmin ? <Redirect to="/organization" />
            : mustFinishSetup ? <SetupCompletionGate>
              {billing && data ? <Overview subscription={data.subscription} latest={data.payments.items[0]} user={session.user} />
                : <><PageHeading title="Your HR workspace" description="Manage your team and people operations." /><section className="panel"><h2>Workspace overview</h2><p>Choose a workspace area from the navigation to continue.</p><Link className="primary-button" href="/employees">Open employee directory</Link></section></>}
            </SetupCompletionGate>
              : billing && data ? <Overview subscription={data.subscription} latest={data.payments.items[0]} user={session.user} />
                : <><PageHeading title="Your HR workspace" description="Manage your team and people operations." /><section className="panel"><h2>Workspace overview</h2><p>Choose a workspace area from the navigation to continue.</p><Link className="primary-button" href="/employees">Open employee directory</Link></section></>}
    </Route>
    <Route path="/login">{isHrAdmin ? <HrAdminDashboard user={session.user} subscription={data?.subscription ?? null} /> : billing && data ? <Overview subscription={data.subscription} latest={data.payments.items[0]} user={session.user} /> : <RestrictedPage />}</Route>
    <Route><section className="state-panel"><h2>Page not found</h2><Link className="primary-button" href="/">Return to overview</Link></section></Route>
  </Switch>;
}

export default function App() {
  return <Router base="/platform"><SessionProvider><WorkspaceLayout><PortalContent /></WorkspaceLayout></SessionProvider></Router>;
}
