using Clinic.Domain;
using Clinic.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace DemoMonth;

/// <summary>The life of the clinic around the patients: opening, people, shelves, machines, bills and wages.</summary>
public sealed partial class Player
{
    private static readonly Guid Branch = new("b0000000-0000-4000-8000-000000000001");
    private static DateTime Time(DateOnly day, string hhmm) => day.ToDateTime(Clock.Time(Clock.Minutes(hhmm)));
    private static DateTime Time(int month, int day, string hhmm) => Time(new DateOnly(2026, month, day), hhmm);
    private void Do(DateTime at, string key, Func<Task> run) => On(at, key, null, run);

    private void Business()
    {
        Opening();
        var days = Enumerable.Range(0, Planner.Last.DayNumber - Planner.First.DayNumber + 1).Select(Planner.First.AddDays).Where(Planner.Open).ToList();
        foreach (var day in days)
        {
            Attendance(day);
            Sterilisation(day);
            Do(Time(day, "17:10"), $"day.{day.Iso()}.parts", PartsDue);
            if (day.DayOfWeek is DayOfWeek.Sunday or DayOfWeek.Wednesday) Do(Time(day, "11:35"), $"day.{day.Iso()}.claims", Claims);
            if (day.DayOfWeek == DayOfWeek.Tuesday) Do(Time(day, "12:15"), $"day.{day.Iso()}.debts", CallAboutDebts);
            if (day.DayOfWeek == DayOfWeek.Thursday) Do(Time(day, "16:20"), $"day.{day.Iso()}.mistakes", CorrectMistakes);
        }
        Shelves(days);
        Bills(days);
        Wages(days);
        Machines();
        Schedule();
        Desk();
    }

    // ---- The week before the opening ----

    private void Opening()
    {
        Do(Time(10, 25, "09:30"), "open.0", async () =>
        {
            var (staff, doctor) = await host.Db(async db =>
            {
                var settings = await db.BusinessSettings.SingleAsync();
                (settings.Stage, settings.BillingFrom) = (ClinicStage.Demo, Planner.First);
                await db.SaveChangesAsync();
                var lead = await db.StaffUsers.Include(u => u.Doctor).SingleAsync(u => u.CanProvisionStaff);
                return (lead.Id, lead.Doctor!.Id);
            });
            (state.Ids["staff.owner"], state.Ids["doctor.owner"]) = (staff, doctor);
            foreach (var (name, id) in await host.Db(db => db.Services.Select(s => new { s.Name, s.Id }).ToDictionaryAsync(s => s.Name, s => s.Id))) state.Ids["service." + name] = id;
        });
        Do(Time(10, 25, "10:00"), "open.1services", async () =>
        {
            var owner = await As(Worker.Owner);
            foreach (var (s, n) in Shop.Services.Select((s, n) => (s, n)).Where(x => !state.Ids.ContainsKey("service." + x.s.Name)))
                state.Ids["service." + s.Name] = (await owner.Post("/api/services", new { name = s.Name, description = s.About, durationMinutes = s.Minutes, active = true, sortOrder = n < 6 ? n : n + 4 })).Id();
        });
        var hour = Time(10, 25, "10:30");
        foreach (var w in Worker.Team.Where(w => w.Key != Worker.Owner))
        {
            hour = hour.AddMinutes(4);
            Do(hour, "open.2staff." + w.Key, () => Hire(w));
        }
        Do(Time(10, 26, "10:00"), "open.3manage", SetUpBusiness);
        Do(Time(10, 26, "14:00"), "open.4forms", async () =>
        {
            var owner = await As(Worker.Owner);
            var forms = await host.Db(db => db.ConsentForms.Select(f => new { f.Id, f.Title }).ToListAsync());
            foreach (var f in forms) { state.Ids["form." + f.Title] = f.Id; await owner.Put($"/api/consent-forms/{f.Id}", new { active = true, firstVisit = !f.Title.Contains("Removing") }); }
            foreach (var t in Templates)
            {
                var made = await owner.Post("/api/templates", new { name = t.Name, description = t.About, scope = "clinic", content = t.Content });
                state.Ids["template." + t.Name] = made.Id();
            }
        });
    }

    private async Task Hire(Worker w)
    {
        var owner = await As(Worker.Owner);
        const string temporary = "Welcome-to-the-team-1";
        await owner.Post("/api/staff", new { fullName = w.Name, email = w.Email, role = w.Role, specialty = w.IsDoctor ? w.Specialty : null, temporaryPassword = temporary });
        var ids = await host.Db(async db =>
        {
            var u = await db.StaffUsers.Include(x => x.Doctor).SingleAsync(x => x.Email == w.Email);
            if (u.Doctor is { } d) { d.Bio = w.Bio; await db.SaveChangesAsync(); }
            return (u.Id, Doctor: u.Doctor?.Id);
        });
        state.Ids["staff." + w.Key] = ids.Id;
        // Their first sign-in at home: the temporary password is replaced by their own.
        var me = host.Person(w.Key);
        await me.Post("/api/auth/staff/login", new { email = w.Email, password = temporary });
        await me.Post("/api/auth/staff/change-password", new { currentPassword = temporary, newPassword = options.Password });
        if (ids.Doctor is not { } doctor) return;
        state.Ids["doctor." + w.Key] = doctor;
        await (await As(w.Key)).Put("/api/doctor/availability", new { workDays = 95, workStart = w.From, workEnd = w.To, breakStart = w.PauseFrom, breakEnd = w.PauseTo, room = $"Room {w.Chair}" });
    }

    private async Task SetUpBusiness()
    {
        var mona = await As("mona");
        for (var n = 1; n <= 6; n++) state.Ids["chair." + n] = (await mona.Post("/api/manage/chairs", new { name = $"Chair {n}", branchId = Branch, active = true, sortOrder = n, version = 0 })).Id();
        foreach (var w in Worker.Team.Where(w => w.IsDoctor)) await mona.Put("/api/manage/chairs/usual", new { doctorId = Id("doctor." + w.Key), chairId = Id("chair." + w.Chair) });
        await mona.Put($"/api/manage/staff/{Id("staff.youssef")}", new
        {
            branchId = Branch,
            permissions = new[] { "billing.view", "billing.invoice", "billing.collect", "billing.price", "billing.refund", "billing.adjust", "insurance.claims", "insurance.manage", "prices.manage", "expenses.manage", "attendance.manage", "reports.view", "stock.use", "stock.manage", "lab.manage", "equipment.log", "equipment.manage" },
        });
        foreach (var p in Shop.Prices) state.Ids["price." + p.Name] = (await mona.Post("/api/manage/prices", new { name = p.Name, price = p.Price, active = true, version = 0 })).Id();
        foreach (var i in Shop.Insurers) state.Ids["insurer." + i.Name] = (await mona.Post("/api/insurance/companies", new { name = i.Name, phone = i.Phone, email = i.Email, paymentDays = i.Days, active = true, version = 0 })).Id();
        foreach (var l in Shop.Labs) state.Ids["lab." + l.Name] = (await mona.Post("/api/lab/labs", new { name = l.Name, phone = l.Phone, active = true, version = 0 })).Id();
        foreach (var s in Shop.Suppliers) state.Ids["supplier." + s.Name] = (await mona.Post("/api/stock/suppliers", new { name = s.Name, phone = s.Phone, active = true, version = 0 })).Id();
        foreach (var s in Shop.Stock) state.Ids["item." + s.Name] = (await mona.Post("/api/stock/items", new { name = s.Name, category = s.Category, unit = s.Unit, lowAt = s.LowAt, expires = s.Expires, tracePatient = s.Trace, active = true, version = 0 })).Id();
        foreach (var w in Worker.Team.Where(w => w.Salary > 0)) await mona.Post($"/api/team/pay/{Id("staff." + w.Key)}", new { fromMonth = "2026-11", monthlySalary = w.Salary, commissionPercent = w.Percent });
        foreach (var e in Equipment) state.Ids["machine." + e.Key] = (await mona.Post("/api/equipment", new { name = e.Name, kind = e.Kind, serialNumber = e.Serial, branchId = Branch, location = e.Place, serviceEveryDays = e.Every, nextServiceOn = e.Next, active = true, version = 0 })).Id();
    }

    private static readonly (string Key, string Name, string Kind, string Serial, string Place, int Every, string Next)[] Equipment =
    [
        ("a", "Autoclave A, 22 litres", "Autoclave", "AX22-10457", "Sterilisation room", 180, "2027-03-20"), ("b", "Autoclave B, 18 litres", "Autoclave", "AX18-08813", "Sterilisation room", 180, "2027-01-12"),
        ("c1", "Dental unit, chair 1", "Dental chair", "DU-55121", "Room 1", 365, "2027-10-01"), ("c2", "Dental unit, chair 2", "Dental chair", "DU-55122", "Room 2", 365, "2027-10-01"), ("c3", "Dental unit, chair 3", "Dental chair", "DU-55123", "Room 3", 365, "2027-10-01"),
        ("c4", "Dental unit, chair 4", "Dental chair", "DU-55124", "Room 4", 365, "2027-10-01"), ("c5", "Dental unit, chair 5", "Dental chair", "DU-55125", "Room 5", 365, "2027-10-01"), ("c6", "Dental unit, chair 6", "Dental chair", "DU-55126", "Room 6", 365, "2027-10-01"),
        ("xray", "Wall X-ray unit with digital sensor", "X-ray", "XR-70-3391", "Room 3", 365, "2027-09-15"), ("air", "Oil-free compressor", "Compressor", "CP-4-2208", "Technical room", 90, "2026-12-20"),
        ("light1", "Curing light 1", "Curing light", "CL-9917", "Room 2", 365, "2027-08-01"), ("light2", "Curing light 2", "Curing light", "CL-9918", "Room 4", 365, "2027-08-01"),
    ];

    private static readonly (string Name, string About, object Content)[] Templates =
    [
        ("Check-up and cleaning", "Healthy mouth, scaling and polishing", new { complaints = new[] { "Routine check-up" }, findings = new[] { "No visible abnormality" }, category = "Preventive review", severity = "Mild", notes = "No new decay. Tartar removed, teeth polished. Small brushes shown.", plan = new[] { new { procedure = "Cleaning / scaling", onVisitTooth = false, status = "Completed" } }, prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), softTissuesNormal = true, oralHygiene = "Good" }),
        ("Filling with composite", "One tooth, rubber dam, bite checked", new { complaints = new[] { "Sensitivity" }, findings = new[] { "Visible cavity" }, category = "Dental caries", severity = "Moderate", notes = "Local anaesthetic, rubber dam, decay removed. Floor hard, no exposure. Placed in layers, bite checked.", plan = new[] { new { procedure = "Composite restoration", onVisitTooth = true, status = "Completed" } }, prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), softTissuesNormal = true, oralHygiene = (string?)null }),
        ("Toothache, first visit", "Pain from the nerve, treatment started", new { complaints = new[] { "Tooth pain" }, findings = new[] { "Visible cavity", "Tenderness" }, category = "Pulpal condition", severity = "Severe", notes = "Cold pain lasts more than a minute. Nerve opened and calmed, temporary filling. Root canal treatment explained.", plan = new[] { new { procedure = "Temporary filling", onVisitTooth = true, status = "Completed" }, new { procedure = "Root canal treatment", onVisitTooth = true, status = "Planned" } }, prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), softTissuesNormal = true, oralHygiene = (string?)null }),
        ("Extraction, aftercare", "Simple extraction with written advice", new { complaints = new[] { "Tooth pain" }, findings = new[] { "Radiographic finding" }, category = "Dental caries", severity = "Severe", notes = "Removed in one piece, bleeding stopped before leaving. Gauze for 30 minutes, soft food, no smoking. Written advice given.", plan = new[] { new { procedure = "Simple extraction", onVisitTooth = true, status = "Completed" } }, prescriptions = new[] { new { medication = "Paracetamol", instructions = "500 mg, 2 tablets every 6 hours if needed, for 3 days. No more than 8 tablets in a day." } }, referrals = Array.Empty<object>(), softTissuesNormal = false, oralHygiene = (string?)null }),
        ("Bleeding gums", "Cleaning and home care", new { complaints = new[] { "Bleeding gums" }, findings = new[] { "Gingival inflammation" }, category = "Periodontal condition", severity = "Mild", notes = "Soft plaque along the gum, no deep pockets. Cleaning done, small brushes chosen and practised.", plan = new[] { new { procedure = "Cleaning / scaling", onVisitTooth = false, status = "Completed" } }, prescriptions = Array.Empty<object>(), referrals = Array.Empty<object>(), softTissuesNormal = false, oralHygiene = "Poor" }),
    ];

    // ---- Working hours ----

    private void Attendance(DateOnly day)
    {
        foreach (var w in Worker.Team.Where(w => w.Key != Worker.Owner))
        {
            if (w.IsDoctor && !Planner.Works(w.Key, day)) continue;
            if (w.Key == "nourhan" && (day > new DateOnly(2026, 11, 30) || day.DayOfWeek is not (DayOfWeek.Sunday or DayOfWeek.Tuesday or DayOfWeek.Thursday))) continue;
            if (w.Key == "youssef" && day >= new DateOnly(2026, 12, 13) && day <= new DateOnly(2026, 12, 14)) continue; // sick
            var d = Dice($"{w.Key}/{day.Iso()}");
            var come = w.Start - d.Next(2, 13) + (d.NextDouble() < 0.07 ? d.Next(12, 25) : 0);
            var go = w.End + d.Next(1, 16);
            Do(day.ToDateTime(Clock.Time(come)).AddSeconds(d.Next(60)), $"in.{day.Iso()}.{w.Key}", () => ClockIn(w.Key));
            var forgot = (w.Key, day.Iso()) is ("sara", "2026-11-19") or ("omar", "2026-12-08") or ("tarek", "2026-12-28");
            if (forgot)
            {
                if (w.Key == "tarek") Do(Time(day.AddDays(1), "14:49"), $"in.{day.AddDays(1).Iso()}.0{w.Key}", () => LeftAt(w.Key, "21:05"));
                else Do(Time(Planner.NextOpen(day.AddDays(1)), "08:20"), $"in.{day.AddDays(1).Iso()}.0{w.Key}", () => LeftAt(w.Key, Clock.Text(w.End + 5)));
                continue;
            }
            Do(day.ToDateTime(Clock.Time(go)).AddSeconds(d.Next(60)), $"out.{day.Iso()}.{w.Key}", async () => await (await As(w.Key)).Post("/api/team/clock-out", new { leftAt = (string?)null }));
        }
    }

    private async Task ClockIn(string who)
    {
        var id = Id("staff." + who);
        // Somebody tried the clock by hand and left it running.
        if (options.Continue && await host.Db(db => db.Attendance.Where(a => a.StaffId == id && a.Out == null && !a.Removed).Select(a => (DateTimeOffset?)a.In).FirstOrDefaultAsync()) is { } since
            && TimeZoneInfo.ConvertTime(since, Cairo).DateTime is var started && DateOnly.FromDateTime(started) < Today) await LeftAt(who, Clock.Text(Math.Min(23 * 60 + 59, (int)started.TimeOfDay.TotalMinutes + 10)));
        await (await As(who)).Post("/api/team/clock-in", new { branchId = Branch });
    }

    private async Task LeftAt(string who, string time) => await (await As(who)).Post("/api/team/clock-out", new { leftAt = time });

    // ---- Sterilisation ----

    private void Sterilisation(DateOnly day)
    {
        async Task Cycle(string machine, string at, string program, string load, string indicator = "Pass", bool spore = false, string? note = null)
        {
            var who = Desk(Here);
            var made = await (await As(who)).Post("/api/equipment/cycles", new { equipmentId = Id("machine." + machine), date = Today.Iso(), time = at, program, load, machine = "Pass", indicator, sporeTest = spore, note });
            if (spore) state.Ids[$"spore.{machine}.{Today.Iso()}"] = made.Id();
        }
        void Plan(string machine, string start, string program, string load, string indicator = "Pass", bool spore = false, string? note = null) =>
            Do(Time(day, start).AddMinutes(38), $"cycle.{day.Iso()}.{machine}.{start}", () => Cycle(machine, start, program, load, indicator, spore, note));
        var d = Dice("cycles/" + day.Iso());
        Do(Time(day, "09:09"), $"cycle.{day.Iso()}.a.test", () => Cycle("a", "08:50", "Bowie-Dick or helix test", "Empty chamber, test pack"));
        var failed = day == new DateOnly(2026, 11, 25);
        Plan("a", "11:30", "134 °C", "Examination sets, 12 pouches", failed ? "Fail" : "Pass", note: failed ? "Indicator strip did not change colour. The load was not used and runs again." : null);
        if (failed) Plan("a", "12:20", "134 °C", "The same 12 pouches again", note: "Second run passed.");
        Plan("b", "13:40", "134 °C", d.Next(2) == 0 ? "Handpieces and burs" : "Surgical set and forceps", spore: day.DayOfWeek == DayOfWeek.Monday);
        Plan("a", "16:30", "134 °C", "Examination sets, 14 pouches", spore: day.DayOfWeek == DayOfWeek.Sunday);
        if (day >= new DateOnly(2026, 12, 1) || d.Next(2) == 0) Plan("b", "19:15", "134 °C", "Implant and surgical set");
        // The spore strips are read two days later.
        foreach (var (machine, weekday) in new[] { ("a", DayOfWeek.Sunday), ("b", DayOfWeek.Monday) })
            if (day.DayOfWeek == weekday) Do(Time(Planner.NextOpen(day.AddDays(2)), "11:12").AddMinutes(machine == "a" ? 0 : 3), $"spore.{day.Iso()}.{machine}", async () => await (await As(Desk(Here))).Post($"/api/equipment/cycles/{Id($"spore.{machine}.{day.Iso()}")}/spore-test", new { result = "Pass" }));
    }

    // ---- Shelves ----

    private readonly Dictionary<(string Visit, string Item), string> _lots = [];
    private readonly List<(DateOnly Day, string Supplier, decimal Cost)> _deliveries = [];
    private readonly List<(DateOnly Day, string Lab, decimal Cost)> _labWork = [];
    private string LotInUse(string item, Visit v) => _lots.GetValueOrDefault((v.Key, item), Shop.Lot(item, 0));

    private void Shelves(List<DateOnly> days)
    {
        var left = Shop.Stock.ToDictionary(s => s.Name, _ => 0);
        var count = Shop.Stock.ToDictionary(s => s.Name, _ => 0);
        var coming = new HashSet<string>();
        var traced = Shop.Stock.Where(s => s.Trace).ToDictionary(s => s.Name, _ => new Queue<string>());
        void Deliver(DateOnly day, string name)
        {
            var s = Shop.Stock.First(x => x.Name == name);
            var n = count[name]++;
            var quantity = s.Delivery + (n > 0 && s.Delivery > 20 ? s.Delivery / 4 : 0);
            left[name] += quantity;
            if (s.Trace) for (var q = 0; q < quantity; q++) traced[name].Enqueue(Shop.Lot(name, n));
            // One batch runs out of date soon and one has just done so: the clinic has to notice.
            var until = !s.Expires ? (DateOnly?)null : n == 0 && name.StartsWith("Fluoride") ? new DateOnly(2027, 1, 24) : n == 0 && name.StartsWith("Alginate") ? new DateOnly(2026, 12, 20) : n == 0 && name.StartsWith("Glass ionomer") ? new DateOnly(2027, 2, 10) : day.AddMonths(16 + (name.Length + n) % 14);
            var supplier = s.Category == "Implants" ? Shop.Suppliers[2].Name : name.Length % 2 == 0 ? Shop.Suppliers[0].Name : Shop.Suppliers[1].Name;
            _deliveries.Add((day, supplier, quantity * s.Cost));
            Do(Time(day, "11:20").AddMinutes(Array.FindIndex(Shop.Stock, x => x.Name == name)), $"stock.{day.Iso()}.in.{name}", async () =>
            {
                var youssef = await As(day < Planner.First ? "mona" : "youssef");
                var lot = Shop.Lot(name, n);
                await youssef.Post("/api/stock/receive", new { itemId = Id("item." + name), branchId = Branch, quantity, lot = s.Expires || s.Trace ? lot : null, expiresOn = until?.Iso(), supplierId = Id("supplier." + supplier), unitCost = s.Cost, receivedOn = day.Iso(), requestId = Fixed($"receive/{name}/{n}") });
                if (s.Trace) state.Ids[$"batch.{name}.{lot}"] = await host.Db(db => db.StockBatches.AsNoTracking().Where(b => b.ItemId == Id("item." + name) && b.Lot == lot).Select(b => b.Id).FirstAsync());
            });
        }
        foreach (var s in Shop.Stock) Deliver(new DateOnly(2026, 10, 28), s.Name);
        var orders = new List<(DateOnly Day, string Name)>();
        string[] forgotten = ["Chlorhexidine mouthwash", "Composite, shade A3", "Orthodontic wires, assorted", "Implant 3.5 × 11.5 mm"];
        foreach (var day in days)
        {
            foreach (var o in orders.Where(o => o.Day == day).ToList()) { Deliver(day, o.Name); coming.Remove(o.Name); orders.Remove(o); }
            var seen = plan.Cases.SelectMany(c => c.Visits).Where(v => v.Day == day && v.Outcome == Outcome.Seen).OrderBy(v => v.Signs).ToList();
            foreach (var v in seen) foreach (var (item, _) in v.Supplies.Where(s => traced.ContainsKey(s.Item)))
                if (traced[item].TryDequeue(out var lot)) { _lots[(v.Key, item)] = lot; left[item]--; }
            var used = seen.SelectMany(v => v.Supplies).Where(s => !traced.ContainsKey(s.Item)).GroupBy(s => s.Item).ToDictionary(g => g.Key, g => g.Sum(x => x.Quantity));
            void Also(string item, int every) { if (seen.Count > 0 && (day.DayNumber % every == 0)) used[item] = used.GetValueOrDefault(item) + 1; }
            used["Nitrile gloves, medium"] = 1 + seen.Count / 14;
            Also("Face masks", 2); Also("Patient bibs", 4); Also("Suction tips", 3); Also("Sterilisation pouches", 5); Also("Surface disinfectant 1 L", 4); Also("Rubber dam sheets", 9); Also("Bonding agent", 14); Also("Diamond burs", 8); Also("Printer paper", 9);
            var now = used.Where(u => left[u.Key] > 0).ToDictionary(u => u.Key, u => Math.Min(u.Value, left[u.Key]));
            foreach (var (item, quantity) in now) left[item] -= quantity;
            if (now.Count > 0) Do(Time(day, "20:48"), $"stock.{day.Iso()}.out", async () =>
            {
                var hana = await As("hana");
                foreach (var (item, quantity) in now.OrderBy(x => x.Key, StringComparer.Ordinal))
                {
                    try { await hana.Post("/api/stock/use", new { itemId = Id("item." + item), branchId = Branch, quantity, batchId = (Guid?)null, patientId = (Guid?)null, reason = "Used today", requestId = Fixed($"use/{item}/{day.Iso()}") }); }
                    catch (Refused r) when (r.Status is 400 or 409) { options.Say($"  shelf: {item} on {day.Iso()}: {r.Body[..Math.Min(120, r.Body.Length)]}"); }
                }
            });
            foreach (var s in Shop.Stock.Where(s => left[s.Name] <= s.LowAt * 1.25 && !coming.Contains(s.Name)))
            {
                if (forgotten.Contains(s.Name) && day >= new DateOnly(2026, 12, 8) && day < new DateOnly(2027, 1, 4)) continue; // still to be ordered: the low-stock list shows it
                coming.Add(s.Name);
                orders.Add((Planner.NextOpen(day.AddDays(2 + s.Name.Length % 3)), s.Name));
            }
        }
        Do(Time(12, 27, "12:40"), "stock.count", async () =>
        {
            var youssef = await As("youssef");
            var batch = await host.Db(db => db.StockBatches.AsNoTracking().Where(b => b.ItemId == Id("item.Patient bibs")).OrderBy(b => b.ReceivedOn).Select(b => b.Id).FirstAsync());
            await youssef.Post("/api/stock/adjust", new { batchId = batch, kind = "Discarded", quantity = 1, reason = "Pack got wet under the sink", requestId = Fixed("adjust/bibs") });
        });
    }

    /// <summary>Implants and graft material are written to the patient, with the lot from the box.</summary>
    private async Task Trace(Visit v, Actor doctor)
    {
        foreach (var (item, quantity) in v.Supplies.Where(s => Shop.Stock.First(x => x.Name == s.Item).Trace))
            if (_lots.TryGetValue((v.Key, item), out var lot))
                await doctor.Post("/api/stock/use", new { itemId = Id("item." + item), branchId = Branch, quantity, batchId = Id($"batch.{item}.{lot}"), patientId = Id(v.Case.Key), reason = v.Reason, requestId = Fixed($"use/{v.Key}/{item}") });
    }

    // ---- Bills the clinic pays ----

    private void Bills(List<DateOnly> days)
    {
        void Pay(DateOnly day, string key, string category, string what, string to, decimal amount, string method = "Bank transfer", string? cancel = null)
        {
            if (day > Planner.Last) return;
            day = Planner.NextOpen(day);
            Do(Time(day, "12:30").AddMinutes(Dice(key).Next(90)), $"bill.{key}", async () =>
            {
                var youssef = await As("youssef");
                var made = await youssef.Post("/api/manage/expenses", new { category, description = what, paidTo = to, amount, paidOn = Today.Iso(), method, reference = method == "Cash" ? null : $"EXP-{Dice(key + "/ref").Next(10000, 99999)}", branchId = Branch, requestId = Fixed("bill/" + key) });
                if (cancel is not null) await youssef.Post($"/api/manage/expenses/{made.Id()}/cancel", new { reason = cancel });
            });
        }
        for (var month = Planner.First; month <= Planner.Last; month = month.AddMonths(1))
        {
            var m = month.ToString("MMMM yyyy", System.Globalization.CultureInfo.InvariantCulture);
            var n = month.Month * 7 + month.Year % 5;
            Pay(month.AddDays(1), $"rent.{month.Iso()}", "Rent", $"Rent for {m}", "Building owner", 45000);
            Pay(month.AddDays(8), $"power.{month.Iso()}", "Utilities", $"Electricity for {m}", "Electricity company", 6400 + n * 37);
            Pay(month.AddDays(9), $"water.{month.Iso()}", "Utilities", "Water", "Water company", 720 + n * 4, "Cash");
            Pay(month.AddDays(10), $"net.{month.Iso()}", "Utilities", "Internet and telephone", "Telephone company", 990, "Card");
            Pay(month.AddDays(26), $"clean.{month.Iso()}", "Other", $"Cleaning service for {m}", "Cleaning company", 5200);
            Pay(month.AddDays(14), $"ads.{month.Iso()}", "Marketing", "Online advertising", "Social media ads", month.Month == 11 ? 4500 : 3200, "Card");
            Pay(month.AddDays(24), $"waste.{month.Iso()}", "Taxes and licences", "Medical waste collection", "Medical waste service", 1450);
        }
        Pay(new(2026, 11, 3), "sign", "Marketing", "Sign above the entrance", "Sign maker", 7800);
        Pay(new(2026, 11, 5), "licence", "Taxes and licences", "Fire safety certificate", "Civil protection office", 2600, "Cash");
        Pay(new(2026, 11, 12), "light", "Equipment", "Curing light", Shop.Suppliers[0].Name, 5400);
        Pay(new(2026, 12, 5), "chair5", "Maintenance", "Suction motor of chair 5 repaired", "Dental service engineer", 1850, "Cash");
        Pay(new(2026, 12, 15), "coffee", "Other", "Coffee, water and flowers for the waiting room", "Shop next door", 640, "Cash");
        Pay(new(2026, 12, 16), "coffee2", "Other", "Coffee, water and flowers for the waiting room", "Shop next door", 640, "Cash", "Entered twice by mistake");
        // Deliveries and laboratory work are paid twice a month, from what was really received.
        var paydays = days.GroupBy(d => (d.Year, d.Month)).SelectMany(g => new[] { g.First(d => d.Day >= 16), g.Max() }).ToList();
        for (var p = 0; p < paydays.Count; p++)
        {
            var (last, before) = (paydays[p], p == 0 ? DateOnly.MinValue : paydays[p - 1]);
            var what = last.Day < 25 ? $"first half of {last:MMMM}" : $"second half of {last:MMMM}";
            Do(Time(last, "17:20"), $"bill.month.{last.Iso()}", async () =>
            {
                var youssef = await As("youssef");
                var goods = _deliveries.Where(d => d.Day > before && d.Day <= last).GroupBy(d => d.Supplier);
                foreach (var g in goods.OrderBy(g => g.Key)) await youssef.Post("/api/manage/expenses", new { category = "Supplies and materials", description = $"Deliveries, {what}", paidTo = g.Key, amount = g.Sum(d => d.Cost), paidOn = Today.Iso(), method = "Bank transfer", reference = $"INV-{Dice(g.Key + last).Next(1000, 9999)}", branchId = Branch, requestId = Fixed($"goods/{g.Key}/{last.Iso()}") });
                foreach (var l in _labWork.Where(w => w.Day > before && w.Day <= last).GroupBy(w => w.Lab).OrderBy(g => g.Key)) await youssef.Post("/api/manage/expenses", new { category = "Laboratory", description = $"Laboratory work, {what}", paidTo = l.Key, amount = l.Sum(w => w.Cost), paidOn = Today.Iso(), method = "Bank transfer", reference = $"LAB-{Dice(l.Key + last).Next(1000, 9999)}", branchId = Branch, requestId = Fixed($"labs/{l.Key}/{last.Iso()}") });
            });
        }
    }

    // ---- Wages ----

    private void Wages(List<DateOnly> days)
    {
        for (var month = new DateOnly(2026, 11, 1); month < new DateOnly(2027, 3, 1); month = month.AddMonths(1))
        {
            var (m, next) = (month.ToString("yyyy-MM"), month.AddMonths(1));
            var preview = days.Last(d => d < next.AddDays(-2));
            Do(Time(preview, "15:40"), $"pay.{m}.0", async () => await (await As("mona")).Post($"/api/team/payroll/{m}/calculate"));
            var day = Planner.NextOpen(next.AddDays(1));
            Do(Time(day, "11:05"), $"pay.{m}.1", async () =>
            {
                var mona = await As("mona");
                var run = await mona.Post($"/api/team/payroll/{m}/calculate");
                var slips = run.GetProperty("payslips").EnumerateArray().ToList();
                foreach (var (name, extra, why, minus, reason) in new[] { ("Hana Mostafa", 600m, "Stayed late on two evenings", 0m, (string?)null), ("Youssef Kamal", 0m, (string?)null, m == "2026-12" ? 400m : 0m, m == "2026-12" ? "Advance paid in cash on 20 December" : null) })
                    if (extra + minus > 0 && slips.FirstOrDefault(s => (s.Str("staff") ?? s.Str("name") ?? s.Str("fullName")) == name) is { ValueKind: System.Text.Json.JsonValueKind.Object } slip)
                        run = await mona.Put($"/api/team/payroll/{m}/payslips/{slip.Id()}", new { extra, extraReason = why, deduction = minus, deductionReason = reason });
                run = await mona.Get($"/api/team/payroll/{m}");
                await mona.Post($"/api/team/payroll/{m}/approve", new { version = run.Version() });
            });
            Do(Time(Planner.NextOpen(day.AddDays(1)), "12:10"), $"pay.{m}.2", async () =>
            {
                var mona = await As("mona");
                var run = await mona.Get($"/api/team/payroll/{m}");
                await mona.Post($"/api/team/payroll/{m}/paid", new { on = Today.Iso(), method = "Bank transfer", version = run.Version() });
            });
        }
        async Task Leave(string who, string type, string from, string to, string note) => await (await As("mona")).Post("/api/team/leave", new { staffId = Id("staff." + who), type, from, to, note });
        Do(Time(11, 25, "13:20"), "leave.rania", () => Leave("rania", "Annual", "2026-12-14", "2026-12-16", "Congress of periodontology"));
        Do(Time(12, 9, "10:15"), "leave.hany", () => Leave("hany", "Sick", "2026-12-09", "2026-12-09", "Flu, back tomorrow"));
        Do(Time(12, 10, "13:00"), "leave.omar", () => Leave("omar", "Annual", "2026-12-23", "2026-12-23", "Family day"));
        Do(Time(12, 13, "10:30"), "leave.youssef", () => Leave("youssef", "Sick", "2026-12-13", "2026-12-14", "Back pain, note from the doctor"));
        Do(Time(12, 27, "14:10"), "leave.sara", () => Leave("sara", "Annual", "2027-01-20", "2027-01-23", "Travel"));
        Do(Time(12, 1, "10:20"), "leaves.nourhan", async () => await (await As(Worker.Owner)).Post($"/api/staff/{Id("staff.nourhan")}/deactivate", new { confirm = true }));
    }

    // ---- Machines ----

    private void Machines()
    {
        async Task Note(string who, string machine, string kind, string by, string note, bool broken = false) => await (await As(who)).Post($"/api/equipment/{Id("machine." + machine)}/records", new { kind, on = Today.Iso(), doneBy = by, note, outOfService = broken });
        Do(Time(11, 10, "13:10"), "machine.1", () => Note("youssef", "a", "Service", "Dental service engineer", "Yearly check, door seal changed."));
        Do(Time(12, 3, "14:20"), "machine.2", () => Note("sara", "c5", "Fault", "Sara Ahmed", "Suction is weak and noisy."));
        Do(Time(12, 5, "12:05"), "machine.3", () => Note("youssef", "c5", "Repair", "Dental service engineer", "Suction motor repaired, works normally."));
        Do(Time(12, 22, "17:45"), "machine.4", () => Note("hana", "light2", "Fault", "Dr. Salma Refaat", "Battery does not hold, light goes off after a few seconds.", true));
        Do(new DateTime(2027, 1, 5, 13, 0, 0), "machine.5", () => Note("youssef", "light2", "Repair", "Delta Dental Supplies", "New battery."));
        Do(new DateTime(2027, 1, 6, 13, 0, 0), "machine.6", () => Note("youssef", "air", "Service", "Dental service engineer", "Filters changed, water drained."));
        Do(new DateTime(2027, 1, 11, 13, 0, 0), "machine.7", () => Note("youssef", "b", "Service", "Dental service engineer", "Half-year check without problems."));
    }

    // ---- Closed days ----

    private void Schedule()
    {
        async Task Away(string who, string? doctor, string from, string to, string reason) => await (await As(who)).Post("/api/time-off", new { doctorId = doctor is null ? (Guid?)null : Id("doctor." + doctor), wholeClinic = doctor is null, from, to, fromTime = (string?)null, toTime = (string?)null, reason });
        Do(Time(11, 2, "15:10"), "away.rania", () => Away("rania", "rania", "2026-12-14", "2026-12-16", "Congress"));
        Do(Time(12, 9, "09:40"), "away.hany", () => Away("sara", "hany", "2026-12-09", "2026-12-09", "Ill"));
        Do(Time(11, 14, "15:15"), "away.omar", () => Away("omar", "omar", "2026-12-23", "2026-12-23", "Family day"));
        Do(Time(12, 5, "12:50"), "away.holiday", () => Away("sara", null, "2027-01-07", "2027-01-07", "Coptic Christmas"));
    }

    /// <summary>What the desk writes when a letter to another doctor is done: our own specialist, or the family doctor.</summary>
    private string Arranged(Visit v, string destination, int word)
    {
        var own = Worker.Team.FirstOrDefault(w => string.Equals(w.Specialty, destination, StringComparison.OrdinalIgnoreCase));
        if (own is null) return word switch { 0 => "Letter handed over. Goes to the family doctor this week.", 1 => "Letter given to the family. They bring the answer to the next visit.", _ => "Called: appointment with the family doctor is made." };
        var next = v.Case.Visits.FirstOrDefault(x => x.Number > v.Number && x.Doctor == own.Key && x.Booked <= Here);
        return next is not null ? $"Booked with {own.Name} on {next.FirstDay.ToString("d MMMM", System.Globalization.CultureInfo.InvariantCulture)}." : word == 0 ? $"Told about {own.Name}, asks the family first and calls back." : $"Has the number for {own.Name} and chooses a day after the exams.";
    }

    // ---- Small things at the desk ----

    private void Desk()
    {
        foreach (var v in plan.Cases.SelectMany(c => c.Visits).Where(v => v.Outcome == Outcome.NoShow))
        {
            var d = Dice(v.Key + "/call");
            Do(Time(Planner.NextOpen(v.Day.AddDays(1)), "10:40").AddMinutes(d.Next(200)), $"call.{v.Key}", async () =>
                await (await As(Desk(Here))).Post("/api/reception/follow-ups", new { kind = "Appointment", targetId = Id(v.Key), note = d.Next(3) switch { 0 => "Called, no answer. Try again tomorrow.", 1 => "Forgot the appointment, will call back for a new one.", _ => "Phone is switched off, sent a message." } }));
        }
        // Stories that end with "come again in half a year": the desk agrees how to remind them, a few are still to be called.
        foreach (var v in plan.Cases.Where(c => c.Visits.Count > 0).Select(c => c.Visits[^1]).Where(v => v is { Outcome: Outcome.Seen, Next: not null }))
        {
            var d = Dice(v.Key + "/recall");
            if (d.NextDouble() < 0.05) continue;
            var month = v.Day.AddDays(v.Next!.Value).ToString("MMMM", System.Globalization.CultureInfo.InvariantCulture);
            var note = v.Next < 60
                ? d.Next(3) switch { 0 => "Called: chooses a day after the holiday and calls back.", 1 => "Called: no pain, comes when the exams are over.", _ => "Called, no answer. Sent a message with our number." }
                : d.Next(4) switch { 0 => $"Next check-up in {month}. Wants a call one week before.", 1 => $"Next check-up in {month}. Does not want to choose a day yet.", 2 => $"Reminder by phone agreed for {month}, best in the evening.", _ => $"Comes in {month} together with the family, will call us." };
            On(Time(Planner.NextOpen(v.Day.AddDays(1)), "11:00").AddMinutes(d.Next(420)), $"recall.{v.Key}", v.Case, async () =>
                await (await As(Desk(Here))).Post("/api/reception/follow-ups", new { kind = "Appointment", targetId = Id(v.Key), note }));
        }
        // Letters to other doctors are handed over or arranged within a few days, a few are still open.
        foreach (var v in plan.Cases.SelectMany(c => c.Visits).Where(v => v.Outcome == Outcome.Seen && v.Letters.Count > 0))
        {
            var d = Dice(v.Key + "/letter");
            if (d.NextDouble() < 0.07) continue;
            var days = d.Next(4);
            var word = d.Next(3);
            On(days == 0 ? v.Leaves.AddMinutes(6 + d.Next(20)) : Time(Planner.NextOpen(v.Day.AddDays(days)), "10:20").AddMinutes(d.Next(400)), $"referral.{v.Key}", v.Case, async () =>
            {
                var (desk, visit) = (await As(Desk(Here)), Id(v.Key + ".visit"));
                foreach (var r in await host.Db(db => db.Referrals.AsNoTracking().Where(r => r.VisitId == visit && r.Status == ReferralStatus.Open).OrderBy(r => r.Id).Select(r => new { r.Id, r.Destination }).ToListAsync()))
                    await desk.Post("/api/reception/follow-ups", new { kind = "Referral", targetId = r.Id, note = Arranged(v, r.Destination, word) });
            });
        }
        // People who would like to come earlier than their booking.
        var wishes = new[] { "Would like to come earlier, any morning.", "Pain comes back sometimes, please call if a time gets free.", "Can be here within an hour.", "Only after 17:00.", "Travels on 15 January, earlier would help.", "Prefers Saturday." };
        var n = 0;
        var waiting = new HashSet<string>();
        foreach (var v in plan.Cases.SelectMany(c => c.Visits).Where(v => v is { Number: > 0, Outcome: Outcome.Seen } && v.Booked >= Time(12, 12, "09:00") && (v.Day.DayNumber - DateOnly.FromDateTime(v.Booked).DayNumber) >= 9).OrderBy(v => v.Booked))
        {
            if (Dice(v.Key + "/wait").NextDouble() > 0.08 || !waiting.Add(v.Case.Key + v.Service)) continue;
            var wish = wishes[n++ % wishes.Length];
            On(v.Booked.AddMinutes(1), $"wait.{v.Key}", v.Case, async () => await (await As(Desk(Here))).Post("/api/reception/waitlist", new { patientId = Id(v.Case.Key), doctorId = Id("doctor." + v.Doctor), serviceId = Id("service." + v.Service), appointmentId = Id(v.Key), note = wish }));
        }
        // A doctor on duty needs the file of somebody else's patient.
        var other = plan.Cases.First(c => c.Visits.Count > 0 && c.Visits[0].Doctor == "nada" && c.Visits.All(v => v.Doctor == "nada") && c.Visits[^1].Day < new DateOnly(2026, 12, 12) && c.Visits[0].Outcome == Outcome.Seen);
        Do(Time(12, 17, "19:12"), "emergency", async () => await (await As("hany")).Post($"/api/doctor/patients/{Id(other.Key)}/emergency-access", new { reason = "Patient calls with strong swelling, Dr. Nada has gone home. Medicines and allergies needed." }));
    }
}
