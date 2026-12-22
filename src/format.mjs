/** @param {import("./plan.mjs").Item[]} items */
export function formatPlan(items) {
  return items
    .map((i) => {
      const from = i.live ? `${i.live.version.slice(0, 8)} (${i.live.commit?.slice(0, 7) ?? "commit unknown"})` : "nothing";
      const lines = [
        `${i.site}: ${i.action === "skip" ? "already live, skipped" : `ship ${i.sha.slice(0, 7)} "${i.subject}"`}`,
        `  live: ${from}   revision: ${i.revision} = ${i.sha.slice(0, 7)}   direction: ${i.direction}`,
      ];
      const sign = i.direction === "back" ? "-" : "+";
      lines.push(...i.commits.slice(0, 20).map((c) => `  ${sign} ${c}`));
      if (i.commits.length > 20) lines.push(`  ... ${i.commits.length - 20} more`);
      lines.push(...i.notes.map((n) => `  note: ${n}`), ...i.blockers.map((b) => `  BLOCKED: ${b}`));
      return lines.join("\n");
    })
    .join("\n");
}

/** @param {import("./record.mjs").Run} run */
export function formatRun(run) {
  const lines = [`run ${run.id}: ${run.status}${run.rehearse ? " (rehearsal)" : ""}`];
  if (run.note) lines.push(`note: ${run.note}`);
  for (const s of run.steps) lines.push(`  ${s.site} ${s.step}: ${s.state}${s.ms === undefined ? "" : ` ${(s.ms / 1000).toFixed(1)}s`}`);
  for (const d of run.deployed) {
    lines.push(`deployed ${d.site} ${d.version} from ${d.sha.slice(0, 7)} (was ${d.previous?.slice(0, 8) ?? "nothing"})`);
  }
  lines.push(...run.problems.map((p) => `PROBLEM: ${p}`));
  return lines.join("\n");
}
