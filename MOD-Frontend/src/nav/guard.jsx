import { Navigate, useParams } from 'react-router';
import { useAuth } from '@/auth/use-auth';
import { adminIn, can, findItem } from '@/nav/menus';

// Shows a built screen only if its menu item is allowed for the user in this module.
export function Guard({ page, children }) {
  const { user } = useAuth();
  const { module } = useParams();
  const item = findItem(module, page);
  if (!item || !can(user, module, item.perm) || (item.admin && !adminIn(user, module))) return <Navigate to={`/${module}/dashboard`} replace />;
  return children;
}
