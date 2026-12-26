// Customers see the shape of the page while the menu loads; the team apps keep
// the lightweight spinner because their layout depends on who is signed in.
export function AppLaunch() {
  const { pathname } = window.location;
  if (pathname === '/' || pathname.startsWith('/c/')) {
    return <div className="app-skeleton" role="status" aria-label="Loading" aria-busy="true">
      <span className="skeleton-head" aria-hidden="true" />
      {[1, 2, 3, 4, 5].map(n => <span key={n} className="skeleton-row" aria-hidden="true" />)}
    </div>;
  }
  return <div className="app-loading" role="status" aria-live="polite" aria-label="Loading" aria-busy="true">
    <span className="app-spinner" aria-hidden="true" />
  </div>;
}
