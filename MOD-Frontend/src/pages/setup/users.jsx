import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy, KeyRound, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { generatePassword } from '@/lib/password';
import { relativeDateTime } from '@/lib/format';
import { FilterSelect } from '@/components/filters';
import { ActiveBadge, Field, FilterBar, FormScreen, PageHeader, SearchBox, Table } from './common';

// Users from the Stitch design ("MOD Gold — Users + new user panel"). Needs users.manage.
// Roles are a Role × Bullion/Jewellery grid; both ticked is sent as module "all".

const ALL = 'all';
const NONE = 'none';
const MODS = ['bullion', 'jewellery'];
const blank = { first_name: '', last_name: '', username: '', phone: '', email: '', location_id: NONE, department_id: NONE, is_active: true, temporary_password: '', roles: {} };

/** [{role_code, module}] → { CODE: {bullion, jewellery} } and back. */
function toGrid(roles) {
  const g = {};
  for (const r of roles) {
    g[r.role_code] ??= { bullion: false, jewellery: false };
    if (r.module === 'all') g[r.role_code] = { bullion: true, jewellery: true };
    else g[r.role_code][r.module] = true;
  }
  return g;
}
function fromGrid(g) {
  return Object.entries(g).flatMap(([role_code, m]) =>
    m.bullion && m.jewellery ? [{ role_code, module: 'all' }] : MODS.filter((k) => m[k]).map((module) => ({ role_code, module })),
  );
}
const sameRoles = (a, b) => JSON.stringify([...a].map((r) => `${r.role_code}:${r.module}`).sort()) === JSON.stringify([...b].map((r) => `${r.role_code}:${r.module}`).sort());

function RolesGrid({ roles, value, onChange, error }) {
  const { t } = useTranslation();
  const set = (code, mod, on) => onChange({ ...value, [code]: { bullion: false, jewellery: false, ...value[code], [mod]: on } });
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('users.roles')}</p>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{t('users.role')}</th>
              {MODS.map((m) => (
                <th key={m} className="w-24 px-3 py-2 text-center font-medium">
                  {t(`modules.${m}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {roles.map((r) => (
              <tr key={r.code}>
                <td className="px-3 py-2">{r.name}</td>
                {MODS.map((m) => (
                  <td key={m} className="px-3 py-2 text-center">
                    {r.modules.includes(m) || r.modules.includes('all') ? (
                      <Checkbox
                        aria-label={`${r.name} · ${t(`modules.${m}`)}`}
                        checked={!!value[r.code]?.[m]}
                        onCheckedChange={(on) => set(r.code, m, on === true)}
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function PasswordShown({ shown, onClose }) {
  const { t } = useTranslation();
  const copy = async () => {
    await navigator.clipboard?.writeText(shown.password);
    toast.success(t('users.copied'));
  };
  return (
    <Dialog open={!!shown} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('users.passwordTitle')}</DialogTitle>
          <DialogDescription>{t('users.passwordText', { name: shown?.name })}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <code className="flex-1 rounded-md border bg-muted px-3 py-2 font-mono text-base" data-testid="shown-password">
            {shown?.password}
          </code>
          <Button type="button" variant="outline" onClick={copy}>
            <Copy /> {t('users.copy')}
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t('users.done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserForm({ target, roles, offices, onClose, onPassword, open }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = target === 'new';
  const { register, control, handleSubmit, reset, setError, setValue, formState: { errors } } = useForm({ defaultValues: blank });
  const officeId = useWatch({ control, name: 'location_id' });
  const depts = useQuery({
    queryKey: ['departments', officeId, 'active'],
    queryFn: async () => (await api(`/departments?status=active&location_id=${officeId}`)).data,
    enabled: !!target && officeId !== NONE,
  });

  useEffect(() => {
    if (!isNew && target) {
      reset({
        ...blank,
        first_name: target.first_name, last_name: target.last_name, username: target.username,
        phone: target.phone ?? '', email: target.email ?? '',
        location_id: target.location_id ? String(target.location_id) : NONE,
        department_id: target.department_id ? String(target.department_id) : NONE,
        is_active: !!target.is_active,
        roles: toGrid(target.roles),
      });
    } else {
      reset({ ...blank, temporary_password: generatePassword() });
    }
  }, [target, isNew, reset]);

  const done = (msg) => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: ['users'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: async ({ v, list }) => {
      const fields = {
        first_name: v.first_name, last_name: v.last_name, phone: v.phone, email: v.email,
        location_id: v.location_id === NONE ? null : Number(v.location_id),
        department_id: v.department_id === NONE ? null : Number(v.department_id),
      };
      if (isNew) return api('/users', { method: 'POST', body: { ...fields, username: v.username, temporary_password: v.temporary_password, roles: list } });
      await api(`/users/${target.id}`, { method: 'PATCH', body: { ...fields, is_active: v.is_active } });
      if (!sameRoles(list, target.roles)) await api(`/users/${target.id}/roles`, { method: 'PUT', body: { roles: list } });
    },
    onSuccess: (_, { v }) => {
      if (isNew) onPassword({ name: `${v.first_name} ${v.last_name}`, password: v.temporary_password });
      done(t('setup.saved'));
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const resetPw = useMutation({
    mutationFn: (password) => api(`/users/${target.id}/reset-password`, { method: 'POST', body: { temporary_password: password } }),
    onSuccess: (_, password) => {
      onPassword({ name: `${target.first_name} ${target.last_name}`, password });
      done(t('users.resetDone'));
    },
  });

  const submit = handleSubmit((v) => {
    save.mutate({ v, list: fromGrid(v.roles) });
  });
  const req = { required: t('signIn.required') };

  return (
    <FormScreen
      open={open}
      title={isNew ? t('users.new') : t('users.edit')}
      description={isNew ? undefined : `@${target?.username}`}
      onClose={onClose}
      onSubmit={submit}
      saving={save.isPending}
      extra={
        !isNew && (
          <Button type="button" variant="ghost" disabled={resetPw.isPending} onClick={() => resetPw.mutate(generatePassword())}>
            <KeyRound /> {t('users.resetPassword')}
          </Button>
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="first_name" label={t('users.firstName')} error={errors.first_name?.message}>
          <Input id="first_name" {...register('first_name', req)} />
        </Field>
        <Field id="last_name" label={t('users.lastName')} error={errors.last_name?.message}>
          <Input id="last_name" {...register('last_name', req)} />
        </Field>
        <Field id="username" label={t('users.username')} error={errors.username?.message} hint={isNew ? t('users.usernameHint') : undefined}>
          <Input id="username" autoComplete="off" disabled={!isNew} {...register('username', req)} />
        </Field>
        <Field id="phone" label={t('offices.phone')}>
          <Input id="phone" type="tel" {...register('phone')} />
        </Field>
        <Field id="email" label={t('offices.email')} error={errors.email?.message} className="sm:col-span-2">
          <Input id="email" type="email" {...register('email')} />
        </Field>
        <Field id="location_id" label={t('users.office')} error={errors.location_id?.message}>
          <Controller
            name="location_id"
            control={control}
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(val) => {
                  field.onChange(val);
                  setValue('department_id', NONE);
                }}
              >
                <SelectTrigger id="location_id" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('users.noOffice')}</SelectItem>
                  {offices.map((o) => (
                    <SelectItem key={o.id} value={String(o.id)}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
        <Field id="department_id" label={t('users.department')} error={errors.department_id?.message}>
          <Controller
            name="department_id"
            control={control}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={officeId === NONE}>
                <SelectTrigger id="department_id" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('users.noDepartment')}</SelectItem>
                  {(depts.data ?? []).map((d) => (
                    <SelectItem key={d.id} value={String(d.id)}>
                      {d.name}
                    </SelectItem>
                  ))}
                  {field.value !== NONE && !(depts.data ?? []).some((d) => String(d.id) === field.value) && (
                    <SelectItem value={field.value}>{target?.department?.name ?? field.value}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      </div>

      {isNew ? (
        <Field id="temporary_password" label={t('users.tempPassword')} error={errors.temporary_password?.message} hint={t('users.tempHint')}>
          <div className="flex gap-2">
            <Input id="temporary_password" autoComplete="off" className="font-mono" {...register('temporary_password', req)} />
            <Button type="button" variant="outline" onClick={() => setValue('temporary_password', generatePassword(), { shouldValidate: true })}>
              <RefreshCw /> {t('users.generate')}
            </Button>
          </div>
        </Field>
      ) : (
        <Controller
          name="is_active"
          control={control}
          render={({ field }) => (
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div>
                <label htmlFor="is_active" className="font-medium">
                  {t('setup.active')}
                </label>
                <p className="text-xs text-muted-foreground">{t('users.activeHint')}</p>
              </div>
              <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} />
            </div>
          )}
        />
      )}

      <Controller
        name="roles"
        control={control}
        rules={{ validate: (g) => fromGrid(g).length > 0 || t('users.needRole') }}
        render={({ field }) => <RolesGrid roles={roles} value={field.value} onChange={field.onChange} error={errors.roles?.message} />}
      />
    </FormScreen>
  );
}

export default function Users() {
  const { t } = useTranslation();
  const { module, id } = useParams();
  // The side panel stays mounted while it closes, so it can slide out.
  const last = useRef(id);
  if (id) last.current = id;
  const [search, setSearch] = useState('');
  const [office, setOffice] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [role, setRole] = useState(ALL);
  const navigate = useNavigate();
  const offices = useQuery({ queryKey: ['locations', 'all', ''], queryFn: async () => (await api('/locations?status=all')).data });
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api('/roles')).data });
  const q = useQuery({
    queryKey: ['users', search, office, status],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status });
      if (search) p.set('search', search);
      if (office !== ALL) p.set('location_id', office);
      return (await api(`/users?${p}`, { signal })).data;
    },
    placeholderData: (p) => p,
  });
  // Stitch shows one role badge per module ("Admin · Bullion", "Admin · Jewellery").
  const roleBadges = (u) => u.roles.flatMap((r) => (r.module === 'all' ? ['bullion', 'jewellery'] : [r.module]).map((m) => ({ key: `${r.role_code}-${m}`, text: `${r.role_name} · ${t(`modules.${m}`)}` })));
  const rows = (q.data ?? []).filter((u) => role === ALL || u.roles.some((r) => r.role_code === role));
  const columns = [
    { key: 'name', label: t('users.name'), title: true, render: (u) => <span className="font-medium">{`${u.first_name} ${u.last_name}`}</span> },
    { key: 'username', label: t('users.username'), render: (u) => <span className="text-muted-foreground">{u.username}</span> },
    {
      key: 'roles',
      label: t('users.roles'),
      wrap: true,
      render: (u) => (
        <div className="flex flex-wrap gap-1">
          {roleBadges(u).map((b) => (
            <Badge key={b.key} variant="outline" className="rounded border-transparent bg-secondary font-medium text-foreground">
              {b.text}
            </Badge>
          ))}
        </div>
      ),
    },
    { key: 'office', label: t('users.office'), render: (u) => u.location?.name ?? '—' },
    { key: 'dept', label: t('users.department'), tablet: false, render: (u) => u.department?.name ?? '—' },
    { key: 'status', label: t('setup.status'), render: (u) => <ActiveBadge active={u.is_active} /> },
    { key: 'last', label: t('users.lastSignIn'), tablet: false, render: (u) => (u.last_login_at ? relativeDateTime(u.last_login_at) : t('users.never')) },
    {
      key: 'more',
      label: '',
      phone: false,
      className: 'w-10 text-right',
      render: (u) => (
        <Button variant="ghost" size="icon-sm" aria-label={t('users.open', { name: `${u.first_name} ${u.last_name}` })} onClick={(e) => (e.stopPropagation(), navigate(`/${module}/users/${u.id}`))}>
          <MoreHorizontal />
        </Button>
      ),
    },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.users')}
        action={
          <Button onClick={() => navigate(`/${module}/users/new`)}>
            <Plus /> {t('users.new')}
          </Button>
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={setSearch} placeholder={t('users.search')} />
        <FilterSelect label={t('users.office')} value={office === ALL ? '' : office} onChange={(v) => setOffice(v || ALL)} options={(offices.data ?? []).map((o) => [o.id, o.name])} />
        <FilterSelect label={t('users.role')} value={role === ALL ? '' : role} onChange={(v) => setRole(v || ALL)} options={(roles.data ?? []).map((r) => [r.code, r.name])} />
        <FilterSelect label={t('setup.status')} value={status === ALL ? '' : status} onChange={(v) => setStatus(v || ALL)} options={[['active', t('setup.active')], ['inactive', t('setup.inactive')]]} />
      </FilterBar>
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('users.empty')} onRowClick={(u) => navigate(`/${module}/users/${u.id}`)} rowLabel={(u) => `${u.first_name} ${u.last_name}`} />
      {last.current && <UserPanel key={last.current} id={last.current} open={!!id} />}
    </div>
  );
}

/** /<module>/users/new and /<module>/users/:id. A new or reset password is shown once, then back to the list. */
function UserPanel({ id, open }) {
  const { module } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const list = `/${module}/users`;
  const [shown, setShown] = useState(null);
  const showing = useRef(false);
  const offices = useQuery({ queryKey: ['locations', 'all', ''], queryFn: async () => (await api('/locations?status=all')).data });
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api('/roles')).data });
  const q = useQuery({ queryKey: ['users', 'one', id], queryFn: async () => (await api(`/users/${id}`)).data, enabled: !isNew });
  if (roles.isPending || (!isNew && q.isPending)) return null;
  return (
    <>
      <UserForm
        open={open}
        target={isNew ? 'new' : q.data}
        roles={roles.data ?? []}
        offices={offices.data ?? []}
        onPassword={(p) => {
          showing.current = true;
          setShown(p);
        }}
        onClose={() => !showing.current && navigate(list)}
      />
      <PasswordShown shown={shown} onClose={() => navigate(list)} />
    </>
  );
}
