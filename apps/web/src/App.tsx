import { Route, Routes } from 'react-router';
import { RequireRole } from './auth/RequireRole';
import { ROLES } from './auth/roles';
import { NAVIGATION } from './components/layout/navigation';
import { PublicLayout } from './components/layout/PublicLayout';
import { WorkspaceLayout } from './components/layout/WorkspaceLayout';
import { LandingPage } from './pages/LandingPage';
import { SignInPage } from './pages/SignInPage';
import { BookPage, ForbiddenPage, NotFoundPage } from './pages/StatusPages';
import { WorkspacePage } from './pages/WorkspacePage';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<LandingPage />} />
        <Route path="book" element={<BookPage />} />
        <Route path="forbidden" element={<ForbiddenPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="sign-in" element={<SignInPage />} />

      {ROLES.map((role) => {
        const [home, ...rest] = NAVIGATION[role].items;
        return (
          <Route
            key={role}
            path={home.to}
            element={
              <RequireRole role={role}>
                <WorkspaceLayout role={role} />
              </RequireRole>
            }
          >
            <Route index element={<WorkspacePage role={role} item={home} isHome />} />
            {rest.map((item) => (
              <Route
                key={item.to}
                path={item.to.slice(home.to.length + 1)}
                element={<WorkspacePage role={role} item={item} isHome={false} />}
              />
            ))}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        );
      })}
    </Routes>
  );
}
