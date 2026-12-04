// apps/client/src/hooks/useDocumentTitle.ts
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { moduleRegistry } from '@argos/types';

const APP_NAME = 'StatBid';
const SEPARATOR = ' - ';

// The routes in routes/index.tsx that are not registry features. The login
// route is deliberately absent: it renders outside AppLayout, so it keeps the
// static title from index.html.
const BASE_ROUTE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/monday-tasks': 'Monday Tasks',
};

// Trailing slashes only, so '/time/' and '/time' resolve alike.
function normalizePath(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 && collapsed.endsWith('/')
    ? collapsed.slice(0, -1)
    : collapsed;
}

// Longest match wins. '/time/benefits' is a registered feature and also a
// prefix of '/time/benefits/balances', so a first-match scan would title every
// benefits tab "Benefits".
function resolveTitle(pathname: string): string {
  const path = normalizePath(pathname);

  const baseTitle = BASE_ROUTE_TITLES[path];
  if (baseTitle !== undefined) {
    return `${baseTitle}${SEPARATOR}${APP_NAME}`;
  }

  let matchedLength = -1;
  let matchedTitle = '';

  moduleRegistry.getModules().forEach((module) => {
    module.features.forEach((feature) => {
      if (feature.disabled === true) return;

      const featurePath = normalizePath(`${module.basePath}/${feature.path}`);
      const isMatch = path === featurePath || path.startsWith(`${featurePath}/`);

      if (isMatch && featurePath.length > matchedLength) {
        matchedLength = featurePath.length;
        matchedTitle = `${feature.name}${SEPARATOR}${module.title}${SEPARATOR}${APP_NAME}`;
      }
    });
  });

  // Unmatched paths are redirected to '/' by the router's catch-all, so this
  // is only reached mid-navigation. Fall back to the static title.
  return matchedTitle !== '' ? matchedTitle : APP_NAME;
}

// Keeps the browser tab title in step with the active route. Called once from
// AppLayout, which is the common ancestor of every titled route.
export function useDocumentTitle(): void {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = resolveTitle(pathname);
  }, [pathname]);
}
