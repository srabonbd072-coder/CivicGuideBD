import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { KnowledgeBaseProvider } from './contexts/KnowledgeBaseContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AssistantPage } from './pages/AssistantPage';
import { KnowledgeBasePage } from './pages/KnowledgeBasePage';
import { LandingPage } from './pages/LandingPage';
import { ServiceDetailsPage } from './pages/ServiceDetailsPage';
import { ServicesDirectoryPage } from './pages/ServicesDirectoryPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <LanguageProvider>
          <KnowledgeBaseProvider>
            <BrowserRouter>
              <Layout>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/services" element={<ServicesDirectoryPage />} />
                  <Route path="/services/:id" element={<ServiceDetailsPage />} />
                  <Route path="/assistant" element={<AssistantPage />} />
                  <Route path="/knowledge-base" element={<KnowledgeBasePage />} />
                  <Route path="/admin" element={<AdminDashboardPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Layout>
            </BrowserRouter>
          </KnowledgeBaseProvider>
        </LanguageProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
