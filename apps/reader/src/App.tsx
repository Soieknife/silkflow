import { Outlet, Route, Routes } from 'react-router-dom'

import { AppShell } from '@/components/AppShell'
import { ScrollManager } from '@/components/ScrollManager'
import { RequireAdmin, RequireAuth } from '@/components/guards'
import { AdminPage } from '@/pages/Admin'
import { AuthPage } from '@/pages/Auth'
import { LandingPage } from '@/pages/Landing'
import { LibraryPage } from '@/pages/Library'
import { NotFoundPage } from '@/pages/NotFound'
import { PublicPage } from '@/pages/Public'
import { PublicDetailPage } from '@/pages/PublicDetail'
import { ReaderPage } from '@/pages/Reader'
import { SettingsPage } from '@/pages/Settings'
import { SubmissionsPage } from '@/pages/Submissions'
import { UploadPage } from '@/pages/Upload'

function ShellLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  )
}

export function App() {
  return (
    <>
      <ScrollManager />
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />

        <Route
          path="/read/:id"
          element={
            <RequireAuth>
              <ReaderPage />
            </RequireAuth>
          }
        />

        <Route element={<ShellLayout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/public" element={<PublicPage />} />
          <Route path="/public/:id" element={<PublicDetailPage />} />
          <Route
            path="/library"
            element={
              <RequireAuth>
                <LibraryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/upload"
            element={
              <RequireAuth>
                <UploadPage />
              </RequireAuth>
            }
          />
          <Route
            path="/submissions"
            element={
              <RequireAuth>
                <SubmissionsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <AdminPage />
              </RequireAdmin>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </>
  )
}
