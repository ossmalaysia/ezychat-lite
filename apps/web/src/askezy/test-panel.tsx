import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { AskEzyProvider, useAskEzy } from './AskEzyContext';
import { AskEzyPanel } from './AskEzyPanel';

/** The app's query client: Ask Ezy's Apply and Undo tell open pages to read the AI setup again. */
export const queryClient = new QueryClient();

/** The open button's name in the tests (the app's own button is in nav/AppNav.tsx). */
const OPEN_LABEL = 'Ask Ezy';

/** Opens the panel, as the rail and tab button do (nav/AppNav.tsx). */
function OpenAskEzy() {
  const { openPanel } = useAskEzy();
  return <Button onClick={() => openPanel()}>{OPEN_LABEL}</Button>;
}

/** The Ask Ezy panel with its open button, inside the router and query client the app gives it. */
export function renderAskEzyPanel() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AskEzyProvider>
          <OpenAskEzy />
          <AskEzyPanel />
        </AskEzyProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
