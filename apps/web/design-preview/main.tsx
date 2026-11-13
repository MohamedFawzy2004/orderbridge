import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Shell } from './kit';
import { HomeScreen, IndexScreen, OrderScreen, WorkbenchScreen } from './screens';
import './preview.css';

const params = new URLSearchParams(location.search);
const direction = params.get('d') === 'b' ? 'b' : 'a';
const screen = params.get('s') ?? 'index';
document.documentElement.dataset.direction = direction;

function App() {
  if (screen === 'home')
    return (
      <Shell active="action">
        <HomeScreen direction={direction} />
      </Shell>
    );
  if (screen === 'workbench')
    return (
      <Shell active="action">
        <WorkbenchScreen />
      </Shell>
    );
  if (screen === 'order')
    return (
      <Shell active="orders">
        <OrderScreen />
      </Shell>
    );
  return <IndexScreen />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
