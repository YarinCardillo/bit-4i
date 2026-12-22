// The administration page: React with shadcn's components, for this page only. It talks to the admin JSON API of
// the server's admin listener; the server serves nothing but the shell.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { Ellipsis, Pencil } from 'lucide-react';
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import './admin.css';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Toaster } from '@/components/ui/sonner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { text, LANGUAGE } from '../ui/strings.js';

const formatDay = (at) => new Date(at).toLocaleDateString(LANGUAGE, { dateStyle: 'medium' });
const formatMoment = (at) => new Date(at).toLocaleString(LANGUAGE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const relative = new Intl.RelativeTimeFormat(LANGUAGE, { numeric: 'always' });
const number = new Intl.NumberFormat(LANGUAGE);
/** @type {[Intl.RelativeTimeFormatUnit, number][]} */
const UNITS = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]];
/** "in 6 days": the largest unit that is at least one. */
function timeLeft(at) {
  const left = at - Date.now();
  const [unit, size] = UNITS.find(([, ms]) => left >= ms) ?? UNITS.at(-1);
  return relative.format(Math.max(1, Math.round(left / size)), unit);
}
const SHORT_ID = [1, 7]; // after the leading "g" of an invited account
const STATE_LABELS = { used: 'adminUsed', revoked: 'adminRevoked', expired: 'adminExpired' };
const DURATIONS = [[1, 'adminDays1'], [7, 'adminDays7'], [30, 'adminDays30'], [90, 'adminDays90']];

/** A request to the admin API. Actions that redirect (303) came back opaque: both count as done. */
async function call(path, params) {
  const response = await fetch(path, { cache: 'no-store', redirect: 'manual', headers: { Accept: 'application/json' },
    ...(params && { method: 'POST', body: new URLSearchParams(params) }) });
  const isJson = response.headers.get('content-type')?.includes('json');
  return { status: response.status, isDone: response.ok || response.type === 'opaqueredirect', data: isJson ? await response.json() : null };
}

const failed = () => toast.error(text('adminFailed'));
const copy = (link) => navigator.clipboard.writeText(link).then(() => toast.success(text('adminCopied')), failed);

// Below this width a table row is a stacked card with its menu in the top right corner.
const ROW = 'max-[899px]:relative max-[899px]:flex max-[899px]:flex-col max-[899px]:gap-1 max-[899px]:py-3';
const CELL = 'px-4 py-2 min-[900px]:h-15 max-[899px]:py-0 max-[899px]:whitespace-normal';
const MUTED = 'text-muted-foreground';

/** One line on a wide screen, cut with the whole text on hover; wrapped on a narrow one. */
const Cut = ({ children, className = '' }) => (
  <span className={cn('block min-w-0 wrap-anywhere min-[900px]:truncate', className)} title={typeof children === 'string' ? children : undefined}>{children}</span>
);

/** @param {{ title: string, count?: number, children: any }} props */
function Section({ title, count, children }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="flex items-baseline gap-2 text-base font-semibold">{title}<span className={cn('font-normal', MUTED)}>{count}</span></h2>
      {children}
    </section>
  );
}

/** columns: [string key or null, classes]. A column's key also labels its value in a stacked row. */
function DataTable({ columns, children }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table className="table-fixed max-[899px]:block">
        <TableHeader className="max-[899px]:sr-only">
          <TableRow className="hover:bg-transparent">
            {columns.map(([key, className], i) => (
              <TableHead key={i} scope="col" className={cn('px-4 text-xs text-muted-foreground', className)}>{key ? text(key) : null}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody className="max-[899px]:block">
          {children.length ? children : (
            <TableRow className={ROW}><TableCell className={cn(CELL, MUTED, 'max-[899px]:block')} colSpan={columns.length}>{text('adminNone')}</TableCell></TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function Cell({ label, className = '', children }) {
  return (
    <TableCell className={cn(CELL, className)}>
      <span className="flex min-w-0 gap-2 min-[900px]:block">
        <span className={cn('shrink-0 min-[900px]:hidden', MUTED)}>{text(label)}</span>
        <Cut>{children}</Cut>
      </span>
    </TableCell>
  );
}

/** A row's actions behind one "..." button. items: [label, run(trigger), isLast]. */
function RowMenu({ name, items }) {
  const trigger = useRef(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={`${text('adminActions')} ${name}`}><Ellipsis /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          {items.map(([label, run, isLast]) => [
            isLast && items.length > 1 ? <DropdownMenuSeparator key="apart" /> : null,
            <DropdownMenuItem key={label} onSelect={() => run(trigger.current)}>{label}</DropdownMenuItem>
          ])}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const ACTIONS = 'w-16 px-4 text-right max-[899px]:absolute max-[899px]:top-1.5 max-[899px]:right-0 max-[899px]:w-auto max-[899px]:px-2';
const WHO = 'max-[899px]:pr-16';

const ACCOUNT_COLUMNS = [['adminAccount'], ['adminCreated', 'w-32'], ['adminLastSignIn', 'w-44'], ['adminAgent', 'w-1/4'], ['buzz', 'w-24 text-right'], [null, 'w-16']];
const REQUEST_COLUMNS = [['adminSignInEmail'], ['adminCreated', 'w-32'], [null, 'w-52']];
const INVITE_COLUMNS = [['adminInvite'], ['adminCreated', 'w-32'], ['adminStatus', 'w-72'], [null, 'w-16']];

function AccountRow({ account, hasTwin, onLink, onEmail, onRevoke }) {
  return (
    <TableRow className={cn(ROW, account.revoked && MUTED)}>
      <TableCell className={cn(CELL, WHO)}>
        <span className="flex min-w-0 gap-2 font-medium">
          <Cut>{account.name}</Cut>
          {hasTwin ? <span className={cn('font-normal', MUTED)}>{account.id.slice(...SHORT_ID)}</span> : null}
        </span>
        <span className={cn('flex min-h-6 min-w-0 items-center gap-2', MUTED)}>
          {account.revoked ? <><Badge variant="secondary">{text('adminRevoked')}</Badge>{account.email ? <Cut>{account.email}</Cut> : null}</>
            : account.email ? <><Cut>{account.email}</Cut>{account.isEmailUnproved ? <Badge variant="secondary">{text('adminEmailUnproved')}</Badge> : null}</>
              : <>
                <Badge>{text('adminNoEmail')}</Badge>
                <Button variant="link" size="xs" className="px-0 underline pointer-coarse:-my-2.5 pointer-coarse:h-11" onClick={(e) => onEmail(e.currentTarget)}>{text('adminAddEmail')}</Button>
              </>}
        </span>
      </TableCell>
      <Cell label="adminCreated">{formatDay(account.createdAt)}</Cell>
      <Cell label="adminLastSignIn">{account.lastSignInAt ? formatMoment(account.lastSignInAt) : <span className={MUTED}>{text('adminNotRecorded')}</span>}</Cell>
      <Cell label="adminAgent">
        {account.agents.length
          ? account.agents.map((agent, i) => <span key={i} className="block wrap-anywhere whitespace-normal">{agent || text('adminUnnamedAgent')}</span>)
          : <span className={MUTED}>{text('adminNotConnected')}</span>}
      </Cell>
      <Cell label="buzz" className="whitespace-nowrap min-[900px]:text-right">{account.buzz == null ? '' : number.format(account.buzz)}</Cell>
      <TableCell className={cn(CELL, ACTIONS)}>
        {account.revoked ? null : <RowMenu name={account.name} items={[
          [text('adminNewLink'), onLink],
          [text(account.email ? 'adminChangeEmail' : 'adminAddEmail'), onEmail],
          [text('adminRevoke'), onRevoke, true]]} />}
      </TableCell>
    </TableRow>
  );
}

function InviteRow({ invite, onRevoke }) {
  const kind = text(invite.forName ? 'adminSignInLink' : invite.tv ? 'adminTvInvite' : 'adminInvite');
  const who = invite.forName ?? invite.email;
  const isOpen = invite.state === 'open';
  const status = isOpen ? `${text('adminExpires')} ${timeLeft(invite.expiresAt)}`
    : invite.usedBy ? `${text('adminUsedBy')} ${invite.usedBy}` : text(STATE_LABELS[invite.state]);
  return (
    <TableRow className={cn(ROW, !isOpen && MUTED)}>
      <TableCell className={cn(CELL, WHO)}>
        <Cut className="font-medium">{kind}</Cut>
        {who ? <Cut className={MUTED}>{who}</Cut> : null}
        {invite.code ? <Cut className="font-mono tracking-widest">{invite.code}</Cut> : null}
      </TableCell>
      <Cell label="adminCreated">{formatDay(invite.createdAt)}</Cell>
      <Cell label="adminStatus">{invite.state === 'revoked' ? <Badge variant="secondary">{status}</Badge> : status}</Cell>
      <TableCell className={cn(CELL, ACTIONS)}>
        {isOpen ? <RowMenu name={who ?? kind} items={[
          ...(invite.link ? [[text('adminCopyLink'), () => copy(invite.link)]] : []),
          [text('adminRevoke'), (trigger) => onRevoke(who ?? kind, trigger), true]]} /> : null}
      </TableCell>
    </TableRow>
  );
}

/** Which access mode is on and what it means. The mode is changed in the file it names, never here. */
function Access({ access, onStop }) {
  return (
    <Section title={text('adminAccess')}>
      <div className="flex flex-col gap-2">
        <p className="max-w-prose text-pretty">{text(`adminAccess_${access.mode}`)}</p>
        {access.domains.length ? <p className="font-medium wrap-anywhere">{access.domains.join(', ')}</p> : null}
        {access.mode !== 'invite' && !access.hasMail ? <p className="max-w-prose text-pretty">{text('adminAccessNoMail')}</p> : null}
        <p className={MUTED}>{`${text('adminAccessSource')} ${access.source}`}</p>
      </div>
      {access.mode === 'invite' ? null : (
        <div className="flex flex-col gap-1">
          <div className="flex h-9 items-center gap-2 pointer-coarse:h-11">
            <Switch id="stop" checked={access.isStopped} onCheckedChange={onStop} aria-describedby="stop-note" />
            <Label htmlFor="stop" className="h-full">{text('adminStopSignUps')}</Label>
          </div>
          <p id="stop-note" className={cn('max-w-prose text-pretty', MUTED)}>{text('adminStopSignUpsNote')}</p>
        </div>
      )}
    </Section>
  );
}

function SignIn({ mode, onDone }) {
  const [token, setToken] = useState('');
  if (mode === 'login') return <p>{text('adminForbidden')}</p>;
  async function submit(e) {
    e.preventDefault();
    const result = await call('/admin/login', { token });
    if (result.isDone) return onDone();
    toast.error(text(result.status === 429 ? 'adminLimited' : result.status === 401 ? 'adminDenied' : 'adminFailed'));
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="token">{text('adminToken')}</Label>
        <Input id="token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </div>
      <Button type="submit">{text('adminSignIn')}</Button>
    </form>
  );
}

function Admin() {
  const [view, setView] = useState(null); // { state } when signed in, { signIn } when not
  const [shownLink, setShownLink] = useState(null); // { link, code, note }
  const [emailOf, setEmailOf] = useState(null); // the account being given an address
  const [email, setEmail] = useState('');
  const [revoking, setRevoking] = useState(null); // { name, detail, path }
  const [days, setDays] = useState(null); // the server's default until one is picked
  const [isTv, setIsTv] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const opener = useRef(null); // where focus returns when a dialog closes
  const linkRef = useRef(null);
  const moreRef = useRef(null);

  async function load() {
    const result = await call('/admin/api/state');
    if (result.status === 401) return setView({ signIn: result.data?.signIn });
    if (!result.isDone) return failed();
    setView({ state: result.data });
  }
  useEffect(() => { load(); }, []);
  useEffect(() => { linkRef.current?.scrollIntoView({ block: 'nearest' }); }, [shownLink]);

  async function act(path, params = {}, onDone = () => {}) {
    const result = await call(path, params);
    if (result.status === 401) return load();
    if (result.data?.error === 'emailTaken') return toast.error(text('adminEmailTaken'));
    if (!result.isDone) return failed();
    if (result.data?.link) setShownLink({ link: result.data.link, code: result.data.code, note: result.data.isMailed === false ? 'adminMailNotSent' : 'adminLinkOnce' });
    onDone();
    return load();
  }

  /** The next page of past invites, added under the ones already shown. */
  async function showMore() {
    setIsLoadingMore(true);
    const result = await call(`/admin/api/invites?cursor=${encodeURIComponent(view.state.pastCursor)}`);
    setIsLoadingMore(false);
    if (result.status === 401) return load();
    if (!result.isDone) return failed();
    const { invites, cursor, total } = result.data;
    setView(({ state }) => ({ state: { ...state, invites: [...state.invites, ...invites], pastCursor: cursor, pastTotal: total } }));
    requestAnimationFrame(() => moreRef.current?.focus());
  }

  const state = view?.state;
  const returnFocus = (e) => { e.preventDefault(); opener.current?.focus(); };
  const editEmail = (account, from) => { opener.current = from; setEmail(account.email ?? ''); setEmailOf(account); };
  const revoke = (name, detail, path, from) => { opener.current = from; setRevoking({ name, detail, path }); };

  let body = null;
  if (view && !state) body = <SignIn mode={view.signIn} onDone={load} />;
  if (state) {
    const active = state.accounts.filter((account) => !account.revoked);
    const names = state.accounts.map((account) => account.name);
    const accounts = [...active, ...state.accounts.filter((account) => account.revoked)];
    const open = state.invites.filter((invite) => invite.state === 'open');
    const past = state.invites.filter((invite) => invite.state !== 'open');
    const duration = days ?? state.defaultDays;
    const inviteRows = (invites) => invites.map((invite) => (
      <InviteRow key={invite.id} invite={invite} onRevoke={(name, from) => revoke(name, `${text('adminCreated')} ${formatDay(invite.createdAt)}`, `/admin/invites/${invite.id}/revoke`, from)} />
    ));
    body = <>
      {shownLink ? (
        <div ref={linkRef} className="flex flex-col gap-2">
          <Label htmlFor="link">{text(shownLink.note)}</Label>
          <div className="flex gap-2">
            <Input id="link" name="link" readOnly value={shownLink.link} aria-label={text('adminLink')} onFocus={(e) => e.target.select()} />
            <Button variant="secondary" onClick={() => copy(shownLink.link)}>{text('adminCopyLink')}</Button>
          </div>
          {shownLink.code ? <p className="font-mono text-2xl tracking-widest" aria-label={text('adminTvCode')}>{shownLink.code}</p> : null}
        </div>
      ) : null}
      {state.access ? <Access access={state.access} onStop={(isStopped) => act('/admin/sign-ups', { stopped: isStopped ? '1' : '0' })} /> : null}
      <Section title={text('adminAccounts')} count={active.length}>
        <DataTable columns={ACCOUNT_COLUMNS}>
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} hasTwin={names.indexOf(account.name) !== names.lastIndexOf(account.name)}
              onLink={() => { setShownLink(null); act(`/admin/accounts/${account.id}/link`); }}
              onEmail={(from) => editEmail(account, from)}
              onRevoke={(from) => revoke(account.name, account.email ?? text('adminNoEmail'), `/admin/accounts/${account.id}/revoke`, from)} />
          ))}
        </DataTable>
      </Section>
      <Section title={text('adminRequests')} count={state.requests.length}>
        <DataTable columns={REQUEST_COLUMNS}>
          {state.requests.map((request) => (
            <TableRow key={request.id} className={ROW}>
              <TableCell className={CELL}><Cut className="font-medium">{request.email}</Cut></TableCell>
              <Cell label="adminCreated">{formatDay(request.createdAt)}</Cell>
              <TableCell className={cn(CELL, 'text-right max-[899px]:pt-2 max-[899px]:text-left')}>
                <span className="flex gap-2 min-[900px]:justify-end">
                  <Button size="sm" onClick={() => act(`/admin/requests/${request.id}/approve`)}>{text('adminApprove')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => act(`/admin/requests/${request.id}/reject`)}>{text('adminReject')}</Button>
                </span>
              </TableCell>
            </TableRow>
          ))}
        </DataTable>
      </Section>
      <Section title={text('adminInvites')} count={open.length}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <ToggleGroup type="single" variant="outline" aria-label={text('adminDays')} value={String(duration)} onValueChange={(value) => { if (value) setDays(Number(value)); }}>
            {DURATIONS.filter(([value]) => value <= state.maxDays).map(([value, key]) => <ToggleGroupItem key={value} value={String(value)}>{text(key)}</ToggleGroupItem>)}
          </ToggleGroup>
          <div className="flex h-9 items-center gap-2 pointer-coarse:h-11">
            <Switch id="tv" checked={isTv} onCheckedChange={setIsTv} />
            <Label htmlFor="tv" className="h-full">{text('adminTvInvite')}</Label>
          </div>
          <Button onClick={() => { setShownLink(null); act('/admin/invites', { days: duration, ...(isTv && { tv: '1' }) }); }}>{text('adminCreate')}</Button>
        </div>
        <DataTable columns={INVITE_COLUMNS}>{inviteRows(open)}</DataTable>
        {open.some((invite) => !invite.link) ? <p className={cn('text-pretty', MUTED)}>{text('adminNoCopy')}</p> : null}
        {past.length ? (
          <details>
            <summary className={cn('cursor-pointer py-2 pointer-coarse:py-3', MUTED)}>{text('adminHistory')} <span>{`${past.length} ${text('adminOf')} ${state.pastTotal}`}</span></summary>
            <div className="flex flex-col gap-3">
              <DataTable columns={INVITE_COLUMNS}>{inviteRows(past)}</DataTable>
              {state.pastCursor ? <Button ref={moreRef} variant="outline" disabled={isLoadingMore} onClick={showMore}>{text('adminShowMore')}</Button> : null}
            </div>
          </details>
        ) : null}
      </Section>
    </>;
  }

  return (
    <main className={cn('mx-auto flex w-full flex-col gap-10 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(3rem,env(safe-area-inset-bottom))]', state ? 'max-w-[1120px]' : 'max-w-sm')}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-balance">{text('adminTitle')}</h1>
        {state ? (
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm"><a href="/"><Pencil />{text('adminEditMap')}</a></Button>
            {state.canSignOut ? <Button variant="ghost" size="sm" onClick={() => act('/admin/logout')}>{text('adminSignOut')}</Button> : null}
          </div>
        ) : null}
      </header>
      {body}

      <Dialog open={!!emailOf} onOpenChange={(isOpen) => { if (!isOpen) setEmailOf(null); }}>
        <DialogContent showCloseButton={false} aria-describedby={undefined} onCloseAutoFocus={returnFocus}>
          <DialogHeader><DialogTitle>{text(emailOf?.email ? 'adminChangeEmail' : 'adminAddEmail')}</DialogTitle></DialogHeader>
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); act(`/admin/accounts/${emailOf.id}/email`, { email }, () => setEmailOf(null)); }}>
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">{text('adminSignInEmail')}</Label>
              <Input id="email" name="email" type="email" maxLength={254} required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEmailOf(null)}>{text('adminCancel')}</Button>
              <Button type="submit">{text('adminSave')}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!revoking} onOpenChange={(isOpen) => { if (!isOpen) setRevoking(null); }}>
        {/* Opened by a click, no button may look selected: focus goes to the box, Tab reaches its buttons. */}
        <AlertDialogContent className="outline-none" onCloseAutoFocus={returnFocus} onOpenAutoFocus={(e) => { e.preventDefault(); /** @type {HTMLElement} */ (e.currentTarget).focus(); }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{`${text('adminRevoke')} ${revoking?.name ?? ''}?`}</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">{revoking?.detail}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{text('adminCancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => act(revoking.path)}>{text('adminRevoke')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Toaster position="bottom-center" toastOptions={{ className: '!font-sans' }} />
    </main>
  );
}

document.title = `${text('officeName')}, ${text('adminTitle')}`;
createRoot(document.getElementById('admin-root')).render(<Admin />);
