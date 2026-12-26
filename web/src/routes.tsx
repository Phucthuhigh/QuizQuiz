import { createBrowserRouter, Link, useRouteError } from 'react-router'
import { AdminPage } from './pages/admin.tsx'
import { AssignmentsPage } from './pages/assignments.tsx'
import { ClassPage, ClassesPage } from './pages/classes.tsx'
import { DashboardPage } from './pages/dashboard.tsx'
import { ExamsPage } from './pages/exams.tsx'
import { GatePage } from './pages/gate.tsx'
import { HomeworkBoard } from './pages/homework.tsx'
import { MaterialsPage } from './pages/materials.tsx'
import { SettingsPage } from './pages/settings.tsx'
import { Shell, SignedIn } from './shell.tsx'

function ErrorPage() {
  const error = useRouteError()
  const missing = typeof error === 'object' && error !== null && 'status' in error && error.status === 404
  return (
    <main className="empty">
      <h1>{missing ? 'Không có trang này' : 'Trang gặp lỗi'}</h1>
      <p>{missing ? 'Đường dẫn có thể đã cũ hoặc gõ thiếu.' : 'Hãy tải lại trang. Bài đang làm đã được lưu trên máy chủ.'}</p>
      <Link className="btn primary" to="/" reloadDocument>Về trang chủ</Link>
    </main>
  )
}

export const router = createBrowserRouter([
  {
    errorElement: <ErrorPage />,
    children: [
      { path: '/dang-nhap', element: <GatePage mode="login" /> },
      { path: '/dang-ky', element: <GatePage mode="register" /> },
      {
        element: <SignedIn />,
        children: [
          { path: '/lam-bai/:id', lazy: async () => ({ Component: (await import('./pages/attempt.tsx')).AttemptPage }) },
          {
            element: <Shell />,
            children: [
              { index: true, element: <DashboardPage /> },
              { path: '/lop', element: <ClassesPage /> },
              { path: '/lop/:id', element: <ClassPage /> },
              { path: '/de', element: <ExamsPage /> },
              { path: '/de/:id', lazy: async () => ({ Component: (await import('./pages/exam-editor.tsx')).ExamEditorPage }) },
              { path: '/de/:id/ket-qua', lazy: async () => ({ Component: (await import('./pages/results.tsx')).ExamResultsPage }) },
              { path: '/bai-giao', element: <AssignmentsPage /> },
              { path: '/bai-giao/:id', lazy: async () => ({ Component: (await import('./pages/results.tsx')).ResultsPage }) },
              { path: '/bai-tap', element: <HomeworkBoard /> },
              { path: '/bai-tap/:id', lazy: async () => ({ Component: (await import('./pages/homework-detail.tsx')).HomeworkPage }) },
              { path: '/thi/:code', lazy: async () => ({ Component: (await import('./pages/intro.tsx')).IntroPage }) },
              { path: '/tai-lieu', element: <MaterialsPage /> },
              { path: '/quan-tri', element: <AdminPage /> },
              { path: '/cai-dat', element: <SettingsPage /> },
            ],
          },
        ],
      },
    ],
  },
])
