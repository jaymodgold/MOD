import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CircleCheck, Circle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/password-input';
import { AuthCard, FieldError } from '@/components/auth-card';
import { useAuth } from '@/auth/use-auth';
import { errorMessage } from '@/lib/query';
import { passwordSchema } from '@/auth/password-schema';
import { cn } from '@/lib/utils';

// Live checklist under the fields, as in the Stitch design.
function Rules({ control }) {
  const { t } = useTranslation();
  const [current, next] = useWatch({ control, name: ['currentPassword', 'newPassword'] });
  const rules = [
    ['ruleLength', next.length >= 8 && next.length <= 72],
    ['ruleLetterNumber', /[A-Za-z]/.test(next) && /[0-9]/.test(next)],
    ['ruleDifferent', next.length > 0 && next !== current],
  ];
  return (
    <ul aria-label={t('changePassword.rulesLabel')} className="space-y-2 pt-1 pb-2">
      {rules.map(([key, ok]) => (
        <li key={key} className={cn('flex items-center gap-2 text-sm', ok ? 'text-success' : 'text-muted-foreground')}>
          {ok ? <CircleCheck className="size-4" aria-hidden /> : <Circle className="size-4" aria-hidden />}
          <span>{t(`changePassword.${key}`)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ChangePassword() {
  const { t } = useTranslation();
  const { changePassword, logout } = useAuth();
  const { register, control, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const msg = (e) => e && (e.message === 'required' ? t('signIn.required') : t(`changePassword.${e.message}`));

  const submit = ({ currentPassword, newPassword }) =>
    changePassword.mutate({ currentPassword, newPassword }, { onSuccess: () => toast.success(t('changePassword.done')) });

  return (
    <AuthCard title={t('changePassword.title')} subtitle={t('changePassword.subtitle')}>
      <form noValidate className="space-y-4" onSubmit={handleSubmit(submit)}>
        <div className="space-y-2">
          <Label htmlFor="currentPassword">{t('changePassword.current')}</Label>
          <PasswordInput id="currentPassword" autoComplete="current-password" {...register('currentPassword')} />
          <FieldError>{msg(errors.currentPassword)}</FieldError>
        </div>
        <div className="space-y-2">
          <Label htmlFor="newPassword">{t('changePassword.next')}</Label>
          <PasswordInput id="newPassword" autoComplete="new-password" {...register('newPassword')} />
          <FieldError>{msg(errors.newPassword)}</FieldError>
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm">{t('changePassword.confirm')}</Label>
          <PasswordInput id="confirm" autoComplete="new-password" {...register('confirm')} />
          <FieldError>{msg(errors.confirm)}</FieldError>
        </div>
        <Rules control={control} />
        <FieldError>{changePassword.error && errorMessage(changePassword.error)}</FieldError>
        <Button type="submit" size="lg" className="h-10 w-full" disabled={changePassword.isPending}>
          {t('changePassword.submit')}
        </Button>
      </form>
      <div className="mt-4 text-center">
        <button type="button" className="text-sm text-muted-foreground hover:text-foreground" onClick={() => logout.mutate()}>
          {t('changePassword.signOut')}
        </button>
      </div>
    </AuthCard>
  );
}
