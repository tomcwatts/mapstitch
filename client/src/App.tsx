import { lazy, Suspense } from "react";
import { Switch, Route } from "wouter";
import StatusPage from "./components/StatusPage";
import Builder from "./pages/Builder";

const PlanMap = lazy(() => import("./pages/PlanMap"));
const Api = lazy(() => import("./pages/Api"));

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="centered-screen">
          <div className="status-card">Loading…</div>
        </div>
      }
    >
      <Switch>
        <Route path="/" component={Builder} />
        <Route path="/m/:slug" component={Builder} />
        <Route path="/p/:slug" component={PlanMap} />
        <Route path="/api" component={Api} />
        <Route>
          <StatusPage title="Page not found" message="Check the link, or start a new map." />
        </Route>
      </Switch>
    </Suspense>
  );
}
