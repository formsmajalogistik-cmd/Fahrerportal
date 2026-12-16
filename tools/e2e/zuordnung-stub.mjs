// Stub der Tabellen abrechnung_zuordnungen(+_protokoll) (Migration 129) für
// die Browsertests — verhält sich wie PostgREST + Trigger: Rechnung/Zusatz
// eingebettet, eindeutige Zuordnung je Rechnung, Position muss zur Rechnung
// gehören, Protokoll bei Setzen/Entfernen.
//
//   const zs = zuordnungStub({ rechnung: (id) => row|null, zusatz: (id) => ({ tour_id, kategorie })|null,
//                              position: (id) => ({ rechnung_id })|null });
//   … im Route-Handler:  if (zs.passt(p)) return zs.antwort(r, req, u);
//   zs.liste / zs.protokoll / zs.log (posts, deletes)

export function zuordnungStub({ rechnung, zusatz, position = () => null, liste = [] }) {
  const protokoll = [];
  const log = { posts: [], deletes: [] };
  let n = 0;
  const rechnungEmbed = (id) => {
    const r = id ? rechnung(id) : null;
    return r ? { id: r.id, rechnungsnummer: r.rechnungsnummer, status: r.status, storniert_am: r.storniert_am ?? null,
      ist_auslagen_rechnung: !!r.ist_auslagen_rechnung, datum: r.datum, auftraggeber_id: r.auftraggeber_id ?? null, niederlassung_id: r.niederlassung_id ?? null } : null;
  };
  const tourDes = (z) => z.tour_id ?? zusatz(z.zusatz_id)?.tour_id ?? null;
  const prot = (z, aktion) => {
    const r = z.rechnung_id ? rechnung(z.rechnung_id) : null;
    protokoll.unshift({ id: `ap${protokoll.length + 1}`, zuordnung_id: z.id, tour_id: tourDes(z), zusatz_id: z.zusatz_id, aktion,
      rechnung_id: z.rechnung_id, rechnungsnummer: r?.rechnungsnummer ?? null, extern_nummer: z.extern_nummer, notiz: z.notiz, grund: null,
      wer: null, wer_name: 'Ad Min', wann: `2026-11-12T10:${String(10 + protokoll.length).padStart(2, '0')}:00Z` });
  };
  return {
    liste, protokoll, log,
    passt: (p) => p === '/rest/v1/abrechnung_zuordnungen' || p === '/rest/v1/abrechnung_zuordnungen_protokoll',
    async antwort(r, req, u) {
      const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
      const sp = u.searchParams; const m = req.method();
      const werte = (k) => sp.getAll(k);
      const inL = (k) => { const v = werte(k).find((x) => x.startsWith('in.')); const mm = v?.match(/^in\.\((.*)\)$/); return mm ? mm[1].split(',').map((x) => x.replace(/"/g, '')) : null; };
      const eqW = (k) => (werte(k).find((x) => x.startsWith('eq.')) ?? '').slice(3);
      if (u.pathname.endsWith('_protokoll')) {
        const t = eqW('tour_id');
        return json(protokoll.filter((x) => !t || x.tour_id === t));
      }
      if (m === 'POST') {
        const rows = JSON.parse(req.postData()); log.posts.push(...rows);
        for (const x of rows) {
          if (x.rechnung_id && liste.some((z) => z.rechnung_id === x.rechnung_id && ((x.tour_id && z.tour_id === x.tour_id) || (x.zusatz_id && z.zusatz_id === x.zusatz_id)))) {
            return json({ code: '23505', message: 'duplicate key value violates unique constraint "uq_az_tour_rechnung"' }, 409);
          }
          if (x.rechnungsposition_id && position(x.rechnungsposition_id)?.rechnung_id !== x.rechnung_id) {
            return json({ code: 'P0001', message: 'ZUORDNUNG_POSITION_FREMD: Die Position gehört nicht zu dieser Rechnung.' }, 400);
          }
        }
        const neu = rows.map((x) => ({ id: `az${++n}`, tour_id: null, zusatz_id: null, rechnungsposition_id: null, extern_nummer: null, notiz: null, ...x,
          erstellt_am: `2026-11-12T10:0${n % 10}:00Z`, erstellt_von_name: 'Ad Min' }));
        liste.push(...neu); neu.forEach((z) => prot(z, 'gesetzt'));
        return json(neu.map((z) => ({ id: z.id })), 201);
      }
      if (m === 'DELETE') {
        const id = eqW('id'); log.deletes.push(id);
        const i = liste.findIndex((z) => z.id === id);
        if (i >= 0) { prot(liste[i], 'entfernt'); liste.splice(i, 1); }
        return r.fulfill({ status: 204 });
      }
      // GET
      const sel = sp.get('select') ?? '';
      let l = liste.slice();
      const tIn = inL('tour_id'); if (tIn) l = l.filter((z) => tIn.includes(z.tour_id));
      const tEq = eqW('tour_id'); if (tEq) l = l.filter((z) => z.tour_id === tEq);
      const zIn = inL('zusatz_id'); if (zIn) l = l.filter((z) => zIn.includes(z.zusatz_id));
      const rEq = eqW('rechnung_id'); if (rEq) l = l.filter((z) => z.rechnung_id === rEq);
      const zt = inL('zusatz.tour_id'); if (zt) l = l.filter((z) => z.zusatz_id && zt.includes(zusatz(z.zusatz_id)?.tour_id));
      if (sel === 'id') return json(l.slice(0, 1).map((z) => ({ id: z.id })));
      const off = Number(sp.get('offset') ?? 0); const lim = Number(sp.get('limit') ?? 1000);
      return json(l.slice(off, off + lim).map((z) => ({ ...z, rechnung: rechnungEmbed(z.rechnung_id),
        ...(sel.includes('zusatz:') ? { zusatz: z.zusatz_id ? zusatz(z.zusatz_id) : null } : {}) })));
    },
  };
}
