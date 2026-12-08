import { defineControlUiPlugin } from "openclaw/plugin-sdk/control-ui";
import type { Change, DisplayFact, Report } from "./snapshot.js";
import "./control-ui.css";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string) {
  const node = element("button", label);
  node.type = "button";
  return node;
}

function fieldTable(rows: (DisplayFact | Change)[], changes: boolean) {
  const table = element("table");
  const headings = changes ? ["Setting", "Baseline", "Current"] : ["Setting", "Current"];
  const head = table.createTHead().insertRow();
  for (const label of headings) {
    const cell = element("th", label);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    const th = element("th", row.setting);
    th.scope = "row";
    th.append(element("small", `${row.area} · ${row.subject}`));
    tr.append(th);
    if ("before" in row) {
      tr.insertCell().textContent = row.before;
      const current = tr.insertCell();
      current.append(element("strong", row.after));
      current.append(element("small", row.membershipChanged ? "Membership changed" : row.kind));
    } else {
      tr.insertCell().textContent = row.value;
    }
  }
  return table;
}

export default defineControlUiPlugin({
  id: "permission-drift",
  activate(host) {
    const page = host.ui.registerPage({
      id: "review",
      label: "Permission Drift",
      mount(container, context) {
        let report: Report | undefined;
        let view: "changes" | "current" = "changes";
        let connected = context.host.connection.connected;
        let pending = false;
        let generation = 0;
        let confirmable = false;

        const main = element("section");
        main.className = "permission-drift";
        main.setAttribute("aria-label", "Permission Drift");
        const header = element("header");
        const title = element("h1", "Permission Drift");
        const intro = element("p", "Review changes to configured access and installed plugins.");
        const toolbar = element("div");
        toolbar.className = "permission-drift__actions";
        const check = button("Check now");
        const save = button("Save baseline");
        toolbar.append(check, save);
        header.append(title, intro, toolbar);

        const status = element("p");
        status.setAttribute("role", "status");
        const dates = element("p");
        dates.className = "permission-drift__dates";
        const confirmation = element("div");
        confirmation.className = "permission-drift__confirmation";
        confirmation.hidden = true;
        const explanation = element("p");
        const confirm = button("Confirm baseline");
        const cancel = button("Cancel");
        const confirmActions = element("div");
        confirmActions.className = "permission-drift__actions";
        confirmActions.append(confirm, cancel);
        confirmation.append(explanation, confirmActions);

        const filters = element("div");
        filters.className = "permission-drift__actions";
        filters.hidden = true;
        const changes = button("Changes");
        const current = button("Current settings");
        const filterLabel = element("label", "Area ");
        const filter = element("select");
        const areas = ["All areas", "Agents", "Tools", "Execution", "Channels", "Plugins"];
        filter.append(...areas.map(area => new Option(area, area)));
        filterLabel.append(filter);
        filters.append(changes, current, filterLabel);
        const content = element("div");
        content.className = "permission-drift__results";
        main.append(header, status, dates, confirmation, filters, content);
        container.replaceChildren(main);

        function render() {
          check.disabled = !connected || pending;
          save.disabled = !connected || pending || !report || !confirmable;
          save.textContent = report?.baseline ? "Replace baseline" : "Save baseline";
          filters.hidden = !report;
          changes.disabled = !report?.baseline;
          changes.setAttribute("aria-pressed", String(view === "changes"));
          current.setAttribute("aria-pressed", String(view === "current"));
          if (!report) {
            dates.textContent = "";
            content.replaceChildren();
            return;
          }
          const checked = new Date(report.checkedAt).toLocaleString();
          dates.textContent = report.baseline
            ? `Baseline saved ${new Date(report.baseline.savedAt).toLocaleString()} · Checked ${checked}`
            : `Checked ${checked}`;
          const delta = view === "changes";
          const rows = (delta ? report.changes : report.current).filter(row => filter.value === areas[0] || row.area === filter.value);
          content.replaceChildren(rows.length ? fieldTable(rows, delta) : element("p",
            delta ? "No changes in this view." : "No configured settings in this view."));
        }

        function dismissConfirmation(restoreFocus = false) {
          confirmation.hidden = true;
          if (restoreFocus) save.focus();
        }

        async function load(replace: boolean) {
          if (pending || !connected || context.signal.aborted) return;
          pending = true;
          confirmable = false;
          const request = ++generation;
          status.textContent = replace ? "Saving baseline…" : "Checking Gateway settings…";
          dismissConfirmation();
          render();
          try {
            const result = replace && report
              ? await context.host.request<Report | { error: string }>("permission-drift.save-baseline", {
                revision: report.revision, baselineId: report.baseline?.id ?? null,
              })
              : await context.host.request<Report | { error: string }>("permission-drift.report", {});
            if (request !== generation || context.signal.aborted) return;
            if ("error" in result) {
              if (!replace) report = undefined;
              status.textContent = result.error;
              return;
            }
            report = result;
            confirmable = true;
            if (!report.baseline) view = "current";
            if (replace) view = "changes";
            const count = report.changes.length;
            status.textContent = replace ? "Baseline saved."
              : !report.baseline ? "No baseline yet. Review the current settings, then save a baseline."
              : count ? `${count} ${count === 1 ? "setting differs" : "settings differ"} from the baseline.`
              : "Current settings match the baseline.";
          } catch {
            if (request !== generation || context.signal.aborted) return;
            if (!replace) report = undefined;
            status.textContent = "Unable to check Permission Drift. The page requires Gateway administrator access.";
          } finally {
            if (request === generation && !context.signal.aborted) {
              pending = false;
              render();
              if (replace) check.focus();
            }
          }
        }

        check.onclick = () => { void load(false); };
        save.onclick = () => {
          explanation.textContent = report?.baseline
            ? "Replace the saved baseline with the settings you just reviewed?"
            : "Save the settings you just reviewed as the comparison baseline?";
          confirmation.hidden = false;
          confirm.focus();
        };
        confirm.onclick = () => { void load(true); };
        cancel.onclick = () => dismissConfirmation(true);
        changes.onclick = () => { view = "changes"; render(); };
        current.onclick = () => { view = "current"; render(); };
        filter.onchange = render;
        const unsubscribe = context.host.subscribe(() => {
          if (connected === context.host.connection.connected) return;
          connected = context.host.connection.connected;
          if (connected) {
            void load(false);
          } else {
            generation += 1;
            pending = false;
            confirmable = false;
            report = undefined;
            dismissConfirmation();
            status.textContent = "Gateway disconnected.";
            render();
          }
        });
        status.textContent = "Waiting for the Gateway.";
        render();
        void load(false);
        return { dispose: unsubscribe };
      },
    });
    const navigation = host.ui.registerNavigation({
      id: "review", label: "Permission Drift", page: { id: "review" }, icon: "activity",
    });
    return () => { navigation(); page(); };
  },
});
