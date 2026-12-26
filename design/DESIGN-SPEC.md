# Design Spec — ZefoHR Restyle

Extracted from `design/ZefoHR – New Organisation Setup & Employee Details.pdf` (148 pages).

---

## 1. Colour Palette

### Primary Colours
| Token | Hex | Usage |
|---|---|---|
| `--navy` | `#00297a` | Sidebar background, login left panel, primary CTA buttons |
| `--primary` | `#123f91` | Links, active states, selected nav items |
| `--ink` | `#0f1b3d` | Headings, body text |
| `--cyan` | `#00a9f4` | Accent highlights, focus rings, active pagination dots |
| `--cyan-light` | `#7fd3fa` | Eyebrow text on dark backgrounds |

### Neutral Colours
| Token | Hex | Usage |
|---|---|---|
| `--page` | `#f4f7fb` | Page background |
| `--paper` | `#ffffff` | Cards, panels, inputs |
| `--line` | `#dfe6f0` | Borders, dividers |
| `--muted` | `#55627a` | Secondary text, descriptions |
| `--label` | `#3b4963` | Form labels |

### Semantic Colours
| Token | Hex | Usage |
|---|---|---|
| `--success` | `#326b53` | Green badges (bg `#e7f6ee`) |
| `--error` | `#c62828` | Error text, destructive (bg `#fff3f2`, border `#efbaba`) |
| `--warning` | `#84600f` | Amber badges (bg `#fff4d9`) |
| `--info` | `#315d7d` | Info notices (bg `#eff8ff`, border `#c9dff0`) |

---

## 2. Typography

**Font Family**: `"Inter", ui-sans-serif, system-ui, sans-serif`

| Element | Size | Weight | Tracking | Colour |
|---|---|---|---|---|
| Page title (h1) | 34px | 650 | −0.045em | `--ink` |
| Section heading (h2) | 15px | 600 | −0.02em | `#213c57` |
| Card title (h3) | 13px | 600 | — | `#27435c` |
| Body text | 12–13px | 400–500 | — | `#526d81` |
| Table header | 9px | 700 | 0.07em uppercase | `#627b8f` |
| Label | 11–13px | 600 | — | `#3b4963` |
| Small / muted | 10–11px | 400 | — | `#627b8f` / `#68778f` |
| Badge | 9–10px | 650 | — | Contextual |
| Eyebrow / nav heading | 9–10px | 700 | 0.12–0.15em uppercase | `#264a88` / `#8ba2b8` |
| Stat number | 23–37px | 600–650 | −0.04em | `#1d3c58` |

---

## 3. Spacing & Layout

| Token | Value | Usage |
|---|---|---|
| Content max-width | 1440px | Main content area |
| Content padding | 39px 44px | `.content-wrap` |
| Section gap | 29px | Between `.section-block` items |
| Card padding | 20–25px | Inside `.panel`, `.module-card` |
| Card border-radius | 16px | Standard cards |
| Panel border-radius | 22px | Large panels (plan, payments, state) |
| Grid gap | 13–15px | Between grid items |
| Form gap | 16–20px | Between form fields |

---

## 4. App Shell

### Sidebar (252px, collapsible to 78px)
- **Background**: `--navy` (`#00297a` per PDF; current app uses `#081c51`)
- **Width**: 252px expanded, 78px collapsed
- **Logo**: White container with 8px radius, holds company logo
- **Nav heading**: 10px uppercase, `#8ba2b8`, 0.15em tracking
- **Nav link**: 13px, 500 weight, `#b3c5d5` colour, 46px min-height, 12px gap, 12px padding, 12px border-radius
- **Nav selected**: White text, `#1e4264` background, `inset 3px 0 #427cdf` box-shadow
- **Nav hover**: `#183956` background, white text
- **Profile section**: Border-top `#ffffff1a`, 12px name, 10px role
- **Help card**: `#183956` bg, `#ffffff1a` border, 16px border-radius

### Topbar (72px)
- **Background**: `#f8fbfd` with `backdrop-filter: blur(12px)` (semi-transparent `f5` alpha)
- **Height**: 72px
- **Position**: Sticky top with z-index 20
- **Border**: Bottom 1px `#e2ebf1`
- **Breadcrumb**: 12px, `#687f93`
- **Workspace status badge**: 9px uppercase, `#234580` text, `#ecf2fb` bg, `#ccdaf1` border, 100px radius
- **Account button**: 11px, `#405a72`, 9px border-radius

### Content Area
- **Max-width**: 1440px centred
- **Padding**: 39px top, 44px sides, 36px bottom
- **Background**: `--page` (`#f4f7fb`)

---

## 5. Components

### Buttons
| Type | Background | Text | Border | Radius | Height | Font |
|---|---|---|---|---|---|---|
| Primary | `#113453` | white | `#113453` | 11px | 41px | 12px / 600 |
| Primary hover | `#17466c` | white | `#17466c` | 11px | 41px | 12px / 600 |
| Secondary | transparent | `#426079` | `#d3e1e8` | 11px | 41px | 12px / 600 |
| Secondary hover | `#eaf3f7` | `#426079` | `#d3e1e8` | 11px | 41px | 12px / 600 |
| Text link | transparent | `#14408c` | none | — | auto | 11px / 600 |
| Compact | transparent | `#426079` | `#d3e1e8` | — | 33px | 10px / 600 |

### Inputs
| Property | Value |
|---|---|
| Min-height | 40px (44px on login) |
| Border | 1px `#d4e1e8` |
| Border-radius | 8px (10px on login) |
| Background | white |
| Text colour | `#29475f` |
| Font size | 12px (14px on login) |
| Focus border | `#1b56bd` |
| Label | 11px, `#3f5c73`, 600 weight, 8px gap below |

### Tables
| Property | Value |
|---|---|
| Header bg | `#f5f9fb` |
| Header text | 9px uppercase, `#627b8f`, 700 weight, 0.07em tracking |
| Header padding | 13–14px 15–16px |
| Cell padding | 13–16px |
| Cell text | 10–11px, `#536e82` |
| Row border | 1px `#edf1f3` top |
| Hover bg | `#f1f4fa` |
| Container | 1px `--line` border, 15px border-radius |

### Cards
| Property | Value |
|---|---|
| Background | `#fbfdfe` |
| Border | 1px `--line` |
| Border-radius | 16px |
| Shadow | `0 2px 8px #1e3e5806` |
| Hover | translateY(−3px), border `#b7c7e2`, shadow `0 8px 20px #1e3e5812` |
| Padding | 20–25px |

### Stat Cards
| Property | Value |
|---|---|
| Min-height | 88px |
| Padding | 17px 19px |
| Label | 10px, `#668096` |
| Value | 23px, 650 weight, `#1d3c58`, −0.04em tracking |
| Grid | 3–4 columns |

### Badges / Status
| Variant | Text | Background |
|---|---|---|
| Green / Active | `#326b53` | `#e7f6ee` |
| Red / Error | `#a63939` | `#fceceb` |
| Amber / Warning | `#84600f` | `#fff4d9` |
| Blue / Info | `#32618a` | `#e8f3ff` |
| Grey / Neutral | `#607587` | `#edf1f4` |
| Included | `#326b53` | `#e6f6ef` |

Badges: 9–10px, 650 weight, 4–5px 7–9px padding, 25px / 99px radius.

### Pagination
- Page number: 30px square, 7px radius
- Active: `#0d7deb` bg, white text, 700 weight
- Hover: `#d6e3ea` border, `#f5f9fb` bg
- Text: 10–11px, `#6c8397`

### Drawers / Modals
- Position: Fixed right, full height
- Width: 500px max
- Shadow: `-10px 0 60px #102b4b26`
- Backdrop: `#102b4b70` with `blur(2px)`
- Header: 27px padding, 20px title
- Content: 27px padding

### Banners
| Type | Border | Background | Text |
|---|---|---|---|
| Warning | `#f0deb4` | `#fff8e9` | `#826021` |
| Error | `#f1cccc` | `#fff2f0` | `#9f3636` |
| Success | `#bddfce` | `#eaf9ef` | `#276446` |
| Info/Notice | `#c9dff0` | `#eff8ff` | `#315d7d` |

All banners: 10px radius, 13px 16px padding, 12px text, 1.8 line-height.

---

## 6. Login Screen (PDF page 2)

Two-column layout: 560px navy panel (left) + fluid card (right).

### Left Panel
- Background: `#00297a`
- Eyebrow: 15px, 600 weight, `#7fd3fa`, 0.08em tracking
- Heading: 44px, 700 weight, white, −0.035em tracking
- Subtext: 17px, `#d3ddf3`, 1.6 line-height
- Pagination dots at bottom (carousel)
- Slide-in animation: translateY(8px) → 0

### Right Panel (Card)
- Max width: 440px
- Padding: 40px
- Border: 1px `#dde4ef`
- Radius: 14px
- Shadow: `0 3px 12px rgb(16 40 82 / 3%)`
- Logo: 170px × 50px
- Title: 26px, 700 weight
- Subtitle: 15px, `#55627a`
- Form gap: 11px
- Input: 44px height, 10px radius, 14px font
- CTA button: `#00297a` bg, 10px radius, 44px height, 14px 600
- Social login: 3-column grid, 44px height, `#c5cfe0` border, 10px radius
- Divider: "Or sign in using" with lines
- Sign-up link: 14px, `#55627a` with `#0a5bc4` link

### Responsive
- Tablet (640–1023px): Stack vertically, story panel shorter, heading 30px
- Mobile (<640px): Story panel minimal (logo only), card full width, 24px padding

---

## 7. Dashboard Layouts

### Admin Dashboard (PDF page 4)
- Stat row: 4 cards across the top (Active users, Setup complete, Compliance gaps, Pending invites, Approvals stuck)
- "Needs your attention" table below
- Two-column bottom: Setup & Go-live (left), Users by role + Plan & billing (right)

### HR Dashboard (PDF page 5)
- Stat row: 5 cards (Headcount, Present today, Pending leave, Payroll, Open positions)
- "To do this week" task table
- Two-column bottom: Headcount by location (left), Payroll status + This month (right)

### Manager Dashboard (PDF page 104)
- Team overview stats
- Approval queue
- Team attendance summary

---

## 8. Key Screen Patterns

### Setup Wizard (Company Setup, pages 6–19)
- Left sidebar: 13 steps with checkmarks (✓) and warning (!) indicators
- Steps grouped: Company (3), Payroll rules (2), Compliance (5), Go live (3)
- Right content: Step-specific form/content
- Progress: "X of 13 steps" in header
- Right-side compliance readiness panel (pages 17–19)

### Employee List (PDF page 37)
- Filter bar: Department, Location, Status, Sort dropdowns
- Applied filters as removable chips
- Bulk action bar when rows selected
- Table: Avatar + Name + Email, ID, Department, Designation, Location, Joined, Status
- Pagination: Rows per page selector + page numbers

### Employee Profile (PDF page 45)
- Header: Name, ID, role, location, manager, join date + Edit/Exit buttons
- Stat row: Tenure, Leave balance, Attendance %, Open requests, Documents
- Sections table: Job, Manager, Salary, Statutory, Bank, Documents — each with detail, updated date, action
- Quick actions grid
- Recent timeline

### Payroll Run (PDF pages 70–72)
- 3-step flow: Inputs → Review → Approve & Pay
- Each step is a full page with specific tables and summaries

### Attendance Overview (PDF page 64)
- Week calendar with day status indicators
- Stat row: Checked in, Late, On leave, Not in yet, Absent
- Daily check-in log table
- Department averages

---

## 9. Page Map (PDF → Section)

| Pages | Section |
|---|---|
| 1 | Flow diagram (reference) |
| 2 | Login |
| 3 | Getting Started wizard |
| 4 | Admin Dashboard |
| 5 | HR Dashboard |
| 6–19 | Company Setup (13 steps) |
| 20 | Add Salary Component |
| 21 | Minimum Wage Rate |
| 22 | Create Salary Template |
| 23 | PT and LWF Rules |
| 24–36 | Manage Account (Company Details, Policy, Structure, Locations, Departments, Designations, Users & Roles) |
| 37 | Employee List |
| 38 | Employee Import |
| 39–42 | Add Employee (image-only) |
| 43–44 | Recruitment + Candidates + Attendance Summary |
| 45 | Employee Profile |
| 46 | Onboarding |
| 47 | Exit / Offboarding |
| 48 | Letters |
| 49 | Leave Policy |
| 50 | Shifts |
| 51 | Attendance Policy |
| 52 | Holidays & Weekly Offs |
| 53 | Shift Roster |
| 54 | Devices |
| 55 | Salary Template |
| 56 | Opening Balances |
| 57 | Compensation Readiness |
| 58 | Go-Live Checklist |
| 59 | Employee Salaries |
| 60 | My Attendance (check-in) |
| 61 | Regularization Requests |
| 62 | Team Daily Board |
| 63 | Leave Tracker Overview |
| 64 | Attendance Overview |
| 65 | Apply Leave |
| 66 | Requests (WFH, On-duty, Comp-off) |
| 67 | Overtime Approval |
| 68 | Attendance Reports |
| 69 | Muster & Lock |
| 70–72 | Run Payroll (Inputs → Review → Approve & Pay) |
| 73 | Payslip |
| 74 | Statutory & Filings |
| 75 | Payroll Overview |
| 76 | Off-cycle Runs |
| 77 | Expense Claims |
| 78 | Loans & Advances |
| 79 | Bank Payment File |
| 80–99 | Settlement, Tax, Reports, more Payroll |
| 100–103 | Team Space |
| 104 | Manager Dashboard |
| 105 | Workflows |
| 106–114 | Organization tabs |
| 115–116 | Performance |
| 117 | Reports |
| 118 | Settings |
| 119–120 | Required Fields (reference) |
| 121–148 | Owner Admin platform screens |

---

## 10. Navigation Structure (from PDF)

### Main Sidebar Items
1. **Home** (dashboard, role-dependent)
2. **Employees** → sub-tabs: Profile, Onboarding, Exit, Letters, Recruitment
3. **Leave Tracker** → sub-tabs: Apply leave, Expense claims
4. **Attendance** → sub-tabs: Overview, My attendance, Team, Regularization, Muster & lock, Setup (Shifts, Attendance policy, Holidays)
5. **Payroll** → sub-tabs: Overview, Run payroll, Compensation, Salary setup, Statutory, Payslips, Settings
6. **Reports**

### Top-level Tabs (shown in topbar/breadcrumb)
- My Space | Team | Organization | Admin | HR

### Secondary Navigation
- **Manage Account** tabs: Users, Company Setup, User Access Control, Manage Service, Automation, Approvals, Subscription
- **Company Setup** sub-tabs: Company Details, Company Policy, Company Structure, Locations, Departments, Designations, Domains and Rebranding, From Addresses, Email Authentication

---

## 11. Iconography

PDF uses simple outline-style icons throughout:
- Module icons: 40px × 40px containers with 12px radius, tinted backgrounds
- Icon colour variants: cyan (`#10439c` on `#e0e8f6`), blue (`#3c75a1` on `#e9f1f8`), lavender (`#6d6ba1` on `#efeff9`)
- Nav icons: 16–20px, `#91afc6` default, `#487fdf` selected
- Action icons: 13–16px inline with text

---

## 12. Shadows & Effects

| Usage | Value |
|---|---|
| Card default | `0 2px 8px #1e3e5806` |
| Card hover | `0 8px 20px #1e3e5812` |
| Hero | `0 14px 34px #1336531c` |
| Primary button | `0 5px 14px #1134531f` |
| Login card | `0 3px 12px rgb(16 40 82 / 3%)` |
| Drawer | `-10px 0 60px #102b4b26` |
| Topbar | None (border-bottom only) |
| Dropdown | `0 14px 32px #173b561c` |

---

## 13. Animation & Transitions

| Element | Property | Duration | Easing |
|---|---|---|---|
| Buttons, links | background, border, shadow, transform | 0.18s | ease (default) |
| Sidebar collapse | width, padding | 0.2s | ease |
| Login slide-in | opacity, translateY | 0.4s | ease |
| Pagination dot width | width | 0.3s | ease |
| Card hover | transform | 0.18s | ease |
| Spinner | rotate | 1s | linear infinite |
| Collapse arrow | rotate | 0.16s | ease |
