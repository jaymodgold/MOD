import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/password-input';
import { AuthCard, FieldError } from '@/components/auth-card';
import { useAuth } from '@/auth/use-auth';
import { errorMessage } from '@/lib/query';

const schema = z.object({
  username: z.string().trim().min(1, 'required'),
  password: z.string().min(1, 'required'),
});

export default function SignIn() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const { register, handleSubmit, formState: { errors } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { username: '', password: '' },
  });

  const failed = login.error && (login.error.status === 401 ? t('signIn.wrong') : errorMessage(login.error));

  return (
    <AuthCard slate title={t('signIn.title')} subtitle={t('signIn.subtitle')}>
      <form noValidate className="space-y-4" onSubmit={handleSubmit((v) => login.mutate(v))}>
        <div className="space-y-2 sm:space-y-1.5">
          <Label htmlFor="username">{t('signIn.username')}</Label>
          <Input id="username" autoComplete="username" autoFocus className="h-10 sm:h-9 sm:rounded-md" aria-invalid={!!errors.username} {...register('username')} />
          <FieldError>{errors.username && t('signIn.required')}</FieldError>
        </div>
        <div className="space-y-2 sm:space-y-1.5">
          <Label htmlFor="password">{t('signIn.password')}</Label>
          <PasswordInput id="password" autoComplete="current-password" className="sm:h-9 sm:rounded-md" aria-invalid={!!errors.password} {...register('password')} />
          <FieldError>{errors.password && t('signIn.required')}</FieldError>
        </div>
        <FieldError>{failed}</FieldError>
        <Button type="submit" size="lg" className="mt-2 h-10 w-full sm:h-9 sm:rounded-md" disabled={login.isPending}>
          {t('signIn.submit')}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-muted-foreground sm:text-xs">{t('signIn.forgot')}</p>
    </AuthCard>
  );
}
