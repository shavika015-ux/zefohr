/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  Building2, FileText, Gauge, Inbox, LayoutGrid, ListTree, LogOut, Newspaper, Pencil, Plus, Route as RouteIcon, Save, Search, Trash2, X, Palette, Sparkles, Handshake, ToggleLeft, ToggleRight,
} from 'lucide-react';
import {
  useGetAdminSummary, useGetAdminRecords, useCreateAdminRecord, useUpdateAdminRecord, useDeleteAdminRecord,
  getGetAdminSummaryQueryKey, getGetAdminRecordsQueryKey,
  getGetPagesQueryKey, getGetPostsQueryKey,
} from '@workspace/api-client-react';
import { arr, errMsg, str, useSection, type AnyObj } from '@/lib/content';
import { BrandMark, ModeToggle, useMe } from '@/components/site/layout';
import { SkeletonBlock } from '@/components/site/primitives';
import { aBtn, aBtnPrimary, aInput, ImageField } from '@/components/admin/json-form';
import { AppearanceAdmin, BrandingAdmin } from './admin-appearance';
import { ClientsAdmin } from './admin-clients';
import { ContentAdmin, PagesAdmin } from './admin-content';
import { MenusAdmin } from './admin-menus';
import { confirmLeave } from '@/lib/site-pages';
import { SeoManager, RedirectsPanel } from './admin-seo';
import { SignedOutPanel, StatusPill, useSignOut } from './dashboard';
import { fmtDate } from './public';
import { cn } from '@/lib/utils';

const TABS = [
  { key: '', label: 'Overview', icon: Gauge },
  { key: 'appearance', label: 'Appearance', icon: Palette },
  { key: 'branding', label: 'Branding', icon: Sparkles },
  { key: 'content', label: 'Content', icon: LayoutGrid },
  { key: 'clients', label: 'Clients', icon: Handshake },
  { key: 'pages', label: 'Pages', icon: FileText },
  { key: 'menus', label: 'Menus', icon: ListTree },
  { key: 'posts', label: 'Blog posts', icon: Newspaper },
  { key: 'seo', label: 'SEO Manager', icon: Search },
  { key: 'organisations', label: 'Organisations', icon: Building2 },
  { key: 'leads', label: 'Leads', icon: Inbox },
  { key: 'redirects', label: 'Redirects', icon: RouteIcon },
];

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      .filter((element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true');
    (dialog?.querySelector<HTMLElement>('[data-testid="button-close-modal"]') ?? focusable()[0] ?? dialog)?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !dialog) return;
      const elements = focusable();
      if (!elements.length) { e.preventDefault(); dialog.focus(); return; }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onClick={(e) => e.stopPropagation()} className={cn('glass-strong max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl p-5 sm:rounded-3xl sm:p-7', wide ? 'max-w-5xl' : 'max-w-2xl')}>
        <div className="mb-5 flex items-center justify-between"><h2 className="font-display text-xl font-bold">{title}</h2><button type="button" onClick={onClose} className={aBtn} aria-label="Close" data-testid="button-close-modal"><X className="h-4 w-4" /></button></div>
        {children}
      </div>
    </div>
  );
}

export function Panel({ title, actions, children, className }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('glass rounded-2xl p-5', className)}>
      {title || actions ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3">{title ? <h2 className="font-display text-lg font-bold">{title}</h2> : <span />}<div className="flex flex-wrap gap-2">{actions}</div></div> : null}
      {children}
    </section>
  );
}

export function LField({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return <label className="block"><span className="mb-1 block text-xs font-medium text-foreground/80">{label}</span>{children}{hint ? <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span> : null}</label>;
}

export function AdminPage() {
  const params = useParams<{ tab?: string }>();
  const tab = params.tab ?? '';
  const me = useMe();
  const signOut = useSignOut();
  if (me.isLoading) return <div className="mx-auto max-w-6xl space-y-4 p-8"><SkeletonBlock className="h-10 w-60" /><SkeletonBlock className="h-80" /></div>;
  if (me.isError || !me.data) return <SignedOutPanel title="Super admin access" text="Sign in with the super admin account configured in your environment secrets." />;
  const user = me.data.user as AnyObj;
  if (user.role !== 'super_admin') return <SignedOutPanel title="Not permitted" text="This area is restricted to the platform super admin. Organisation admins use the dashboard." />;

  return (
    <div className="min-h-[100dvh] lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="sticky top-0 z-30 border-b border-white/[0.06] bg-[color:var(--ph-bg)]/90 backdrop-blur lg:h-[100dvh] lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between p-4 lg:block lg:p-5">
          <Link href="/" data-testid="link-admin-site"><BrandMark /></Link>
          <div className="flex items-center gap-2 lg:mt-3 lg:justify-between"><span className="hidden font-mono text-[10px] uppercase tracking-[0.2em] text-[color:var(--ph-pink)] lg:block">Super admin</span><ModeToggle className="h-8 w-8" /></div>
        </div>
        <nav className="scrollbar-thin flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3">
          {TABS.map((t) => (
            <Link key={t.key} href={t.key ? `/admin/${t.key}` : '/admin'} onClick={(e) => { if (!confirmLeave()) e.preventDefault(); }} className={cn('flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition', tab === t.key ? 'bg-white/[0.08] text-foreground' : 'text-muted-foreground hover:bg-white/[0.04] hover:text-foreground')} data-testid={`link-admin-${t.key || 'overview'}`}>
              <t.icon className="h-4 w-4" />{t.label}
            </Link>
          ))}
        </nav>
        <div className="hidden p-4 lg:absolute lg:bottom-0 lg:block lg:w-full">
          <div className="truncate text-xs text-muted-foreground">{str(user.email)}</div>
          <button type="button" onClick={signOut.run} className={cn(aBtn, 'mt-2 w-full justify-center')} data-testid="button-admin-logout"><LogOut className="h-3.5 w-3.5" />Log out</button>
        </div>
      </aside>
      <main className="min-w-0 p-4 sm:p-8">
        {tab === '' && <Overview />}
        {tab === 'appearance' && <AppearanceAdmin />}
        {tab === 'branding' && <BrandingAdmin />}
        {tab === 'content' && <ContentAdmin />}
        {tab === 'clients' && <ClientsAdmin />}
        {tab === 'pages' && <PagesAdmin />}
        {tab === 'menus' && <MenusAdmin />}
        {tab === 'posts' && <PostsAdmin />}
        {tab === 'seo' && <SeoManager />}
        {tab === 'organisations' && <OrgsAdmin />}
        {tab === 'leads' && <LeadsAdmin />}
        {tab === 'redirects' && <RedirectsPanel />}
        {!TABS.some((t) => t.key === tab) && <p className="text-muted-foreground">Unknown section.</p>}
        <button type="button" onClick={signOut.run} className={cn(aBtn, 'mt-10 lg:hidden')} data-testid="button-admin-logout-mobile"><LogOut className="h-3.5 w-3.5" />Log out</button>
      </main>
    </div>
  );
}

function Overview() {
  const q = useGetAdminSummary();
  const s = (q.data ?? {}) as AnyObj;
  const cards = [['Organisations', s.organisations], ['Active trials', s.active_trials], ['Leads', s.leads], ['Published pages', s.published_pages], ['Published posts', s.published_posts]];
  return (
    <div>
      <h1 className="font-display text-3xl font-bold"><span className="text-gradient">Control room</span></h1>
      <p className="mt-1 text-sm text-muted-foreground">Everything on the public site is edited from here. Changes go live within seconds.</p>
      {q.isError ? <p className="mt-6 text-red-300">{errMsg(q.error)} <button className="underline" onClick={() => q.refetch()}>Retry</button></p> : null}
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {cards.map(([k, v]) => (
          <div key={String(k)} className="glass rounded-2xl p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{String(k)}</div>
            {q.isLoading ? <SkeletonBlock className="mt-2 h-8 w-16" /> : <div className="font-display mt-1 text-3xl font-bold" data-testid={`text-summary-${String(k).toLowerCase().replace(/\s/g, '-')}`}>{str(v, '0')}</div>}
          </div>
        ))}
      </div>
      <Panel title="Recent activity" className="mt-6">
        {arr<AnyObj>(s.recent_activity).length ? (
          <ul className="divide-y divide-white/[0.05]">
            {arr<AnyObj>(s.recent_activity).map((a, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span><span className="font-mono text-xs text-[color:var(--ph-cyan)]">{str(a.action)}</span> <span className="text-foreground/85">{str(a.entity)}</span> <span className="text-muted-foreground">{str(a.actor)}</span></span>
                <span className="font-mono text-[11px] text-muted-foreground">{a.at ? new Date(String(a.at)).toLocaleString('en-IN') : ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No activity yet. Edits, sign-ups and SEO changes will appear here.</p>}
      </Panel>
    </div>
  );
}

function useRecords(entity: 'pages' | 'posts' | 'organisations' | 'leads') {
  const qc = useQueryClient();
  const q = useGetAdminRecords(entity, { query: { queryKey: getGetAdminRecordsQueryKey(entity) } });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: getGetAdminRecordsQueryKey(entity) });
    void qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() });
    if (entity === 'pages') void qc.invalidateQueries({ queryKey: getGetPagesQueryKey() });
    if (entity === 'posts') void qc.invalidateQueries({ queryKey: getGetPostsQueryKey() });
  };
  return { q, rows: arr<AnyObj>(q.data), invalidate };
}

function Table({ head, children, empty }: { head: string[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b border-white/[0.07] text-left font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{head.map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-white/[0.05]">{children}</tbody>
      </table>
      {empty ? <p className="py-10 text-center text-sm text-muted-foreground">Nothing here yet.</p> : null}
    </div>
  );
}

const blankPost = { slug: '', title: '', excerpt: '', body_md: '', cover_image_url: '', cover_image_alt: '', author: '', tags: [] as string[], status: 'draft', published_at: '' };

function PostsAdmin() {
  const { q, rows, invalidate } = useRecords('posts');
  const create = useCreateAdminRecord();
  const update = useUpdateAdminRecord();
  const del = useDeleteAdminRecord();
  const [edit, setEdit] = useState<AnyObj | null>(null);
  const [tags, setTags] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const open = (p: AnyObj) => { setEdit(structuredClone({ ...blankPost, ...p, published_at: p.published_at ? String(p.published_at).slice(0, 16) : '' })); setTags(arr<string>(p.tags).join(', ')); };
  const saveIt = (publish?: boolean) => {
    if (!edit) return;
    const status = publish ? 'published' : edit.status;
    const data: AnyObj = {
      slug: edit.slug, title: edit.title, excerpt: edit.excerpt, body_md: edit.body_md, cover_image_url: edit.cover_image_url, cover_image_alt: edit.cover_image_alt, author: edit.author,
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean), status,
      published_at: edit.published_at ? new Date(edit.published_at).toISOString() : status === 'published' ? new Date().toISOString() : null,
    };
    const opts = { onSuccess: () => { invalidate(); setEdit(null); } };
    if (edit.id) update.mutate({ entity: 'posts', id: String(edit.id), data }, opts); else create.mutate({ entity: 'posts', data }, opts);
  };
  const set = (k: string) => (e: { target: { value: string } }) => setEdit({ ...edit, [k]: e.target.value });
  const err = create.error ?? update.error;
  return (
    <div>
      <h1 className="font-display text-3xl font-bold">Blog posts</h1>
      <Panel className="mt-6" actions={<button className={aBtnPrimary} onClick={() => open(blankPost)} data-testid="button-new-post"><Plus className="h-3.5 w-3.5" />New post</button>}>
        {q.isLoading ? <SkeletonBlock className="h-40" /> : (
          <Table head={['Title', 'Slug', 'Status', 'Published', '']} empty={!rows.length}>
            {rows.map((r) => (
              <tr key={String(r.id)} data-testid={`row-post-${String(r.id)}`}>
                <td className="px-3 py-2.5">{str(r.title)}</td>
                <td className="px-3 py-2.5 font-mono text-xs">/blog/{str(r.slug)}</td>
                <td className="px-3 py-2.5"><span className="font-mono text-xs uppercase">{str(r.status)}</span></td>
                <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{fmtDate(r.published_at)}</td>
                <td className="px-3 py-2.5"><div className="flex justify-end gap-1">
                  {r.status !== 'published' ? <button className={aBtn} onClick={() => update.mutate({ entity: 'posts', id: String(r.id), data: { ...r, status: 'published', published_at: r.published_at ?? new Date().toISOString() } }, { onSuccess: invalidate })} data-testid={`button-publish-post-${String(r.id)}`}>Publish</button> : <button className={aBtn} onClick={() => update.mutate({ entity: 'posts', id: String(r.id), data: { ...r, status: 'draft' } }, { onSuccess: invalidate })} data-testid={`button-unpublish-post-${String(r.id)}`}>Unpublish</button>}
                  <button className={aBtn} onClick={() => open(r)} data-testid={`button-edit-post-${String(r.id)}`}><Pencil className="h-3 w-3" /></button>
                  <button className={cn(aBtn, 'text-red-300')} onClick={() => { if (window.confirm('Delete this post?')) del.mutate({ entity: 'posts', id: String(r.id) }, { onSuccess: invalidate }); }} data-testid={`button-delete-post-${String(r.id)}`}><Trash2 className="h-3 w-3" /></button>
                </div></td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {edit ? (
        <Modal title={edit.id ? 'Edit post' : 'New post'} onClose={() => setEdit(null)} wide>
          <div className="grid gap-4 sm:grid-cols-2">
            <LField label="Title"><input className={aInput} value={str(edit.title)} onChange={(e) => setEdit({ ...edit, title: e.target.value, slug: edit.id || edit.slug ? edit.slug : '' })} onBlur={() => { if (!edit.slug) setEdit({ ...edit, slug: str(edit.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }); }} data-testid="input-post-title" /></LField>
            <LField label="Slug"><input className={cn(aInput, 'font-mono')} value={str(edit.slug)} onChange={set('slug')} data-testid="input-post-slug" /></LField>
            <LField label="Author"><input className={aInput} value={str(edit.author)} onChange={set('author')} data-testid="input-post-author" /></LField>
            <LField label="Tags (comma separated)"><input className={aInput} value={tags} onChange={(e) => setTags(e.target.value)} data-testid="input-post-tags" /></LField>
            <div className="sm:col-span-2"><LField label="Cover image"><ImageField value={str(edit.cover_image_url)} onChange={(value) => setEdit({ ...edit, cover_image_url: value })} onBusyChange={setImageBusy} path="post-cover" /></LField></div>
            <LField label="Cover image description"><input className={aInput} value={str(edit.cover_image_alt)} onChange={set('cover_image_alt')} data-testid="input-post-cover-alt" /></LField>
            <div className="grid grid-cols-2 gap-3">
              <LField label="Status"><select className={aInput} value={str(edit.status)} onChange={set('status')} data-testid="select-post-status"><option value="draft">Draft</option><option value="published">Published</option></select></LField>
              <LField label="Publish date"><input type="datetime-local" className={aInput} value={str(edit.published_at)} onChange={set('published_at')} data-testid="input-post-date" /></LField>
            </div>
            <div className="sm:col-span-2"><LField label="Excerpt"><textarea className={cn(aInput, 'min-h-[70px]')} value={str(edit.excerpt)} onChange={set('excerpt')} data-testid="input-post-excerpt" /></LField></div>
            <div className="sm:col-span-2"><LField label="Body (markdown)" hint="Supports ## headings, lists, **bold**, *italic*, `code`, [links](/pricing) and > quotes."><textarea className={cn(aInput, 'min-h-[260px] font-mono text-xs')} value={str(edit.body_md)} onChange={set('body_md')} data-testid="input-post-body" /></LField></div>
          </div>
          {err ? <p className="mt-3 text-sm text-red-300">{errMsg(err)}</p> : null}
          <div className="mt-6 flex justify-end gap-2"><button className={aBtn} onClick={() => saveIt()} disabled={imageBusy || create.isPending || update.isPending} data-testid="button-save-post">Save</button><button className={aBtnPrimary} onClick={() => saveIt(true)} disabled={imageBusy || create.isPending || update.isPending} data-testid="button-publish-post">Save and publish</button></div>
        </Modal>
      ) : null}
    </div>
  );
}

const SUB_STATUSES = ['trial', 'pending_payment', 'active', 'past_due', 'cancelled', 'expired'];

async function websiteAdminJson<T>(path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(`/api/v1/admin${path}`,{
    ...init,
    credentials:"same-origin",
    headers:{"Content-Type":"application/json",...init.headers},
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(str(body.error, str(body.message, "The request could not be completed.")));
  return body as T;
}

interface HrmsTenantOption {
  id:string;
  name:string;
  slug:string;
  status:string;
  plan_code:string|null;
  plan_name:string|null;
  subscription_status:string|null;
  modules:HrmsModuleAccess[];
}

interface HrmsPlanOption {
  code:string;
  name:string;
  is_active:boolean;
}

interface HrmsModuleAccess {
  code:string;
  name:string;
  enabled:boolean;
  depends_on:string[];
}

function moduleDependsOn(code:string,target:string,modules:HrmsModuleAccess[],visited=new Set<string>()):boolean{
  if(visited.has(code))return false;
  visited.add(code);
  const module=modules.find(item=>item.code===code);
  return (module?.depends_on??[]).some(dependency=>
    dependency===target||moduleDependsOn(dependency,target,modules,visited));
}

function HrmsModuleAccessTable(){
  const [items,setItems]=useState<HrmsTenantOption[]|null>(null);
  const [plans,setPlans]=useState<HrmsPlanOption[]>([]);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState("");
  const [planEditor,setPlanEditor]=useState<string|null>(null);
  const [loading,setLoading]=useState(true);
  const load=()=>{
    setLoading(true);
    setError("");
    void websiteAdminJson<{items:HrmsTenantOption[];plans:HrmsPlanOption[]}>("/hrms-tenants").then(result=>{
      setItems(result.items??[]);
      setPlans(result.plans??[]);
    }).catch((problem:unknown)=>{
      setError(problem instanceof Error?problem.message:"Could not load HRMS workspaces.");
    }).finally(()=>setLoading(false));
  };
  useEffect(()=>{load();},[]);

  const changeModule=async(tenant:HrmsTenantOption,module:HrmsModuleAccess)=>{
    const enabled=!module.enabled;
    const dependents=tenant.modules.filter(candidate=>
      candidate.enabled&&candidate.code!==module.code&&
      moduleDependsOn(candidate.code,module.code,tenant.modules));
    if(!enabled&&!window.confirm(
      `Disable ${module.name} for ${tenant.name}?${dependents.length
        ?` This also disables ${dependents.map(item=>item.name).join(", ")}.`
        :""} Access stops immediately; existing data is kept.`,
    ))return;
    const key=`${tenant.id}:${module.code}`;
    setBusy(key);setError("");
    try{
      const result=await websiteAdminJson<{changed:Array<{code:string;enabled:boolean}>}>(
        `/hrms-tenants/${tenant.id}/modules/${encodeURIComponent(module.code)}`,
        {method:"PATCH",body:JSON.stringify({enabled})},
      );
      const changes=new Map((result.changed??[]).map(entry=>[entry.code,entry.enabled]));
      setItems(current=>current?.map(item=>item.id!==tenant.id?item:{
        ...item,
        modules:item.modules.map(feature=>changes.has(feature.code)
          ?{...feature,enabled:changes.get(feature.code)!}
          :feature),
      })??null);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not update this feature.");}
    finally{setBusy("");}
  };

  const changePlan=async(tenant:HrmsTenantOption,planCode:string)=>{
    if(!planCode||planCode===tenant.plan_code)return;
    const plan=plans.find(item=>item.code===planCode);
    if(!plan)return;
    const previous=tenant.plan_name??tenant.plan_code??"No plan";
    if(!window.confirm(
      `Change the HRMS plan for ${tenant.name} from ${previous} to ${plan.name}? This changes only the HRMS plan tier. Trial/payment status, access state, modules, and the separate website registration are not changed.`,
    ))return;
    const key=`${tenant.id}:plan`;
    setBusy(key);setError("");
    try{
      await websiteAdminJson<{success:boolean}>(
        `/hrms-tenants/${tenant.id}/plan`,
        {method:"PATCH",body:JSON.stringify({plan_code:planCode})},
      );
      setItems(current=>current?.map(item=>item.id===tenant.id
        ?{...item,plan_code:plan.code,plan_name:plan.name}
        :item)??null);
      setPlanEditor(null);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not change the HRMS plan.");}
    finally{setBusy("");}
  };

  const changeAccess=async(tenant:HrmsTenantOption)=>{
    const enabled=tenant.status==="suspended";
    if(!enabled&&!window.confirm(
      `Disable all HRMS access for ${tenant.name}? The organisation will be suspended immediately. Its data, plan, modules, and website registration will be kept.`,
    ))return;
    const key=`${tenant.id}:access`;
    setBusy(key);setError("");
    try{
      const result=await websiteAdminJson<{status:string}>(
        `/hrms-tenants/${tenant.id}/access`,
        {method:"PATCH",body:JSON.stringify({enabled})},
      );
      setItems(current=>current?.map(item=>item.id===tenant.id
        ?{...item,status:result.status??(enabled?"active":"suspended")}
        :item)??null);
    }catch(problem){setError(problem instanceof Error?problem.message:"Could not change organisation access.");}
    finally{setBusy("");}
  };

  return <Panel title="HRMS module access" actions={<button type="button" className={aBtn} onClick={load} disabled={loading}>{loading?"Refreshing…":"Refresh workspaces"}</button>}>
    <p className="mb-4 text-sm text-muted-foreground">Manage each HRMS workspace directly. All modules start enabled. Disabling a module blocks that feature immediately; dependent modules are turned off too, and existing data is kept. HRMS plan changes do not change trial/payment status or the separate website registration below.</p>
    {error?<p className="mb-4 rounded-xl border border-red-300/20 bg-red-400/[0.06] p-3 text-sm text-red-200" role="alert">{error}</p>:null}
    {items===null&&loading?<SkeletonBlock className="h-40"/>:items&&items.length>0?
      <Table head={["HRMS organisation","Billing status / access","Modules"]}>
        {items.map(tenant=><tr key={tenant.id} data-testid={`row-hrms-tenant-${tenant.id}`}>
          <td className="px-3 py-3"><div className="font-medium">{tenant.name}</div><div className="font-mono text-[11px] text-muted-foreground">{tenant.slug}</div></td>
          <td className="px-3 py-3">
            <div className="mb-2"><span className="mr-2 text-xs text-muted-foreground">Billing</span><StatusPill s={tenant.subscription_status??"unknown"}/></div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Workspace</span>
              <StatusPill s={tenant.status}/>
              <button
                type="button"
                role="switch"
                aria-checked={tenant.status==="active"||tenant.status==="read_only"}
                aria-label={`${tenant.status==="suspended"?"Enable":"Disable"} all HRMS access for ${tenant.name}`}
                data-testid={`switch-hrms-access-${tenant.id}`}
                className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs",tenant.status==="suspended"?"border-red-300/30 bg-red-300/10 text-red-200":"border-emerald-300/30 bg-emerald-300/10 text-emerald-200")}
                disabled={Boolean(busy)||!["active","read_only","suspended"].includes(tenant.status)}
                onClick={()=>void changeAccess(tenant)}
              >
                {busy===`${tenant.id}:access`?"Saving…":tenant.status==="suspended"?"Enable all":"Disable all"}
              </button>
            </div>
            <div className="mt-2">
              <button
                type="button"
                className="text-xs text-sky-300 underline underline-offset-2"
                aria-expanded={planEditor===tenant.id}
                aria-controls={`hrms-plan-editor-${tenant.id}`}
                disabled={Boolean(busy)||!tenant.plan_code||plans.length===0}
                onClick={()=>setPlanEditor(current=>current===tenant.id?null:tenant.id)}
              >{planEditor===tenant.id?"Close plan options":"Change HRMS plan"}</button>
              {planEditor===tenant.id?<div id={`hrms-plan-editor-${tenant.id}`} className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Current: {tenant.plan_name??tenant.plan_code}</span>
                <select
                  className={`${aInput} min-w-36`}
                  value={tenant.plan_code??""}
                  aria-label={`Select HRMS plan for ${tenant.name}`}
                  data-testid={`select-hrms-plan-${tenant.id}`}
                  disabled={Boolean(busy)}
                  onChange={event=>void changePlan(tenant,event.target.value)}
                >
                  {plans.map(plan=><option key={plan.code} value={plan.code}>{plan.name}{plan.is_active?"":" (inactive)"}</option>)}
                </select>
              </div>:null}
            </div>
          </td>
          <td className="px-3 py-3"><div className="flex flex-wrap gap-2">
            {tenant.modules.map(module=><button
              key={module.code}
              type="button"
              role="switch"
              aria-checked={module.enabled}
              aria-label={`${module.enabled?"Disable":"Enable"} ${module.name} for ${tenant.name}`}
              data-testid={`switch-hrms-module-${tenant.id}-${module.code}`}
              className={cn("inline-flex min-w-28 items-center justify-end gap-2 rounded-full border px-3 py-1.5 text-xs",module.enabled?"border-emerald-300/30 bg-emerald-300/10 text-emerald-200":"border-white/10 bg-white/[0.03] text-muted-foreground")}
              disabled={Boolean(busy)}
              onClick={()=>void changeModule(tenant,module)}
            >
              {busy===`${tenant.id}:${module.code}`?"Saving…":<>{module.name}: {module.enabled?"On":"Off"}{module.enabled?<ToggleRight className="h-5 w-5"/>:<ToggleLeft className="h-5 w-5"/>}</>}
            </button>)}
            {!tenant.modules.length?<span className="text-xs text-muted-foreground">No modules in the catalogue</span>:null}
          </div></td>
        </tr>)}
      </Table>
      :items&&items.length===0?<div className="rounded-xl border border-white/[0.08] p-6 text-center text-sm text-muted-foreground">No HRMS workspaces yet. New HRMS organisations will appear here automatically.</div>:null}
  </Panel>;
}

function OrgsAdmin() {
  const { q, rows, invalidate } = useRecords('organisations');
  const pricing = useSection('pricing');
  const update = useUpdateAdminRecord();
  const [edit, setEdit] = useState<AnyObj | null>(null);
  const [filter, setFilter] = useState('');
  const sub = (r: AnyObj) => (r.subscription ?? r) as AnyObj;
  const list = rows.filter((r) => !filter || JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()));
  return (
    <div>
      <h1 className="font-display text-3xl font-bold">Organisations</h1>
      <p className="mt-1 text-sm text-muted-foreground">Choose HRMS modules for each workspace and manage website signup records.</p>
      <div className="mt-6"><HrmsModuleAccessTable /></div>
      <Panel title="Website registrations and subscriptions" className="mt-6" actions={<input className={cn(aInput, 'w-56')} placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="input-org-search" />}>
        <p className="mb-4 text-sm text-muted-foreground">Payments are not automated. Mark a subscription active only after confirming payment offline.</p>
        {q.isLoading ? <SkeletonBlock className="h-40" /> : (
          <Table head={['Organisation', 'Industry', 'Plan', 'Status', 'Trial ends', '']} empty={!list.length}>
            {list.map((r) => (
              <tr key={String(r.id)} data-testid={`row-org-${String(r.id)}`}>
                <td className="px-3 py-2.5"><div>{str(r.name)}</div><div className="font-mono text-[11px] text-muted-foreground">{str(r.slug)}</div></td>
                <td className="px-3 py-2.5 text-muted-foreground">{str(r.industry)}</td>
                <td className="px-3 py-2.5 capitalize">{str(sub(r).plan_key)}</td>
                <td className="px-3 py-2.5"><StatusPill s={str(sub(r).status)} /></td>
                <td className="px-3 py-2.5 font-mono text-xs">{fmtDate(sub(r).trial_ends_at)}</td>
                <td className="px-3 py-2.5 text-right"><button className={aBtn} onClick={() => setEdit({ id: r.id, name: r.name, plan_key: str(sub(r).plan_key), status: str(sub(r).status), trial_ends_at: sub(r).trial_ends_at ? String(sub(r).trial_ends_at).slice(0, 10) : '' })} data-testid={`button-edit-org-${String(r.id)}`}><Pencil className="h-3 w-3" />Subscription</button></td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {edit ? (
        <Modal title={`Subscription: ${str(edit.name)}`} onClose={() => setEdit(null)}>
          <div className="grid gap-4 sm:grid-cols-3">
            <LField label="Plan"><select className={aInput} value={str(edit.plan_key)} onChange={(e) => setEdit({ ...edit, plan_key: e.target.value })} data-testid="select-org-plan">{arr<AnyObj>(pricing.plans).map((p) => <option key={str(p.key)} value={str(p.key)}>{str(p.name)}</option>)}</select></LField>
            <LField label="Status"><select className={aInput} value={str(edit.status)} onChange={(e) => setEdit({ ...edit, status: e.target.value })} data-testid="select-org-status">{SUB_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></LField>
            <LField label="Trial ends"><input type="date" className={aInput} value={str(edit.trial_ends_at)} onChange={(e) => setEdit({ ...edit, trial_ends_at: e.target.value })} data-testid="input-org-trial" /></LField>
          </div>
          {update.isError ? <p className="mt-3 text-sm text-red-300">{errMsg(update.error)}</p> : null}
          <div className="mt-6 flex justify-end"><button className={aBtnPrimary} disabled={update.isPending} onClick={() => update.mutate({ entity: 'organisations', id: String(edit.id), data: { plan_key: edit.plan_key, status: edit.status, trial_ends_at: edit.trial_ends_at ? new Date(edit.trial_ends_at).toISOString() : null } }, { onSuccess: () => { invalidate(); setEdit(null); } })} data-testid="button-save-org"><Save className="h-3.5 w-3.5" />Save</button></div>
        </Modal>
      ) : null}
    </div>
  );
}

function LeadsAdmin() {
  const { q, rows, invalidate } = useRecords('leads');
  const del = useDeleteAdminRecord();
  const [open, setOpen] = useState<AnyObj | null>(null);
  return (
    <div>
      <h1 className="font-display text-3xl font-bold">Leads</h1>
      <Panel className="mt-6">
        {q.isLoading ? <SkeletonBlock className="h-40" /> : (
          <Table head={['Name', 'Email', 'Organisation', 'Received', '']} empty={!rows.length}>
            {rows.map((r) => (
              <tr key={String(r.id)} className="cursor-pointer hover:bg-white/[0.02]" onClick={() => setOpen(r)} data-testid={`row-lead-${String(r.id)}`}>
                <td className="px-3 py-2.5">{str(r.name)}</td>
                <td className="px-3 py-2.5 font-mono text-xs">{str(r.email)}</td>
                <td className="px-3 py-2.5 text-muted-foreground">{str(r.organisation)}</td>
                <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{fmtDate(r.created_at)}</td>
                <td className="px-3 py-2.5 text-right"><button className={cn(aBtn, 'text-red-300')} onClick={(e) => { e.stopPropagation(); if (window.confirm('Delete this lead?')) del.mutate({ entity: 'leads', id: String(r.id) }, { onSuccess: invalidate }); }} data-testid={`button-delete-lead-${String(r.id)}`}><Trash2 className="h-3 w-3" /></button></td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
      {open ? (
        <Modal title={str(open.name)} onClose={() => setOpen(null)}>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">{['email', 'phone', 'organisation'].map((k) => <div key={k}><dt className="font-mono text-[10px] uppercase text-muted-foreground">{k}</dt><dd>{str(open[k], '-')}</dd></div>)}</dl>
          <p className="mt-4 whitespace-pre-wrap rounded-xl bg-white/[0.03] p-4 text-sm">{str(open.message)}</p>
          <a href={`mailto:${str(open.email)}`} className={cn(aBtnPrimary, 'mt-4')} data-testid="link-reply-lead">Reply by email</a>
        </Modal>
      ) : null}
    </div>
  );
}
