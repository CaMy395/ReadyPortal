import { sections } from "./DailyBriefing";

test("separates overdue work and counts only primary gaps within seven days", () => {
  const rows = sections({tasks:[{text:"Call",due_date:"2026-12-15"},{text:"Test",due_date:"2026-12-16"},{completed:true}],
    gigs:["16","22","23"].map(d => ({date:"2026-12-"+d,staff_needed:2,claimed_by:["A",null],backup_claimed_by:["B"]}))}, "2026-12-16");
  expect(rows[0][2]).toEqual(["2026-12-15 · Call"]);
  expect(rows[1][2]).toHaveLength(2);
  expect(rows[1][2][0]).toContain("1 needed");
  expect(rows[2][2]).toBeUndefined();
  expect(rows[3][2]).toHaveLength(1);
});
test("keeps pending, paid and cancelled quotes out of balance review", () => {
  const rows = sections({quotes:[{status:"Pending"},{paid_in_full:true},{status:"Canceled"},{deposit_amount:25}].map(q=>({...q,total_amount:100,client_name:"A"})),
    payments:[{client_name:"B",balance_due:10}]}, "2026-12-16");
  expect(rows[4][2]).toHaveLength(1);
  expect(rows[5][2]).toEqual(["A · $75.00"]);
  expect(rows[6][2]).toEqual(["B · $10.00"]);
});
