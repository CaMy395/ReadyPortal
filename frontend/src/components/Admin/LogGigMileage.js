import React, { useState } from 'react';

export default function LogGigMileage({ apiUrl, year, onLogged }) {
  const [gigs, setGigs] = useState(null);
  const [selected, setSelected] = useState([]);
  const [origin, setOrigin] = useState('');
  const [destinations, setDestinations] = useState({});
  const [failedIds, setFailedIds] = useState([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('internalAuthToken')}` });

  async function open() {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`${apiUrl}/api/admin/mileage/missing-gigs?year=${year}`, { headers: headers() });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load past gigs.');
      setGigs(data);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    if (busy || selected.length === 0) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`${apiUrl}/api/admin/mileage/log-gigs`, {
        method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gigIds: selected,
          startAddress: origin,
          destinations: Object.fromEntries(selected.filter(id => destinations[id]?.trim()).map(id => [id, destinations[id].trim()])),
        }),
      });
      const results = await response.json();
      if (!response.ok) throw new Error(results.error || 'Could not save mileage.');
      const cleared = new Set(results.filter(row => row.status !== 'failed').map(row => Number(row.id)));
      const failed = results.length - cleared.size;
      setFailedIds(results.filter(row => row.status === 'failed').map(row => Number(row.id)));
      const logged = results.filter(row => row.status === 'logged').length;
      setGigs(current => current.filter(gig => !cleared.has(Number(gig.id))));
      setSelected(current => current.filter(id => !cleared.has(id)));
      setMessage(`${logged} ${logged === 1 ? 'round trip' : 'round trips'} logged.${failed ? ` ${failed} could not be routed. Check the addresses and try again.` : ''}`);
      onLogged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  const visibleGigs = (gigs || []).filter(gig =>
    `${gig.date} ${gig.client || ''} ${gig.event_type} ${gig.location}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div>
      <button type="button" disabled={busy} onClick={gigs ? () => { setGigs(null); setSelected([]); setSearch(''); setDestinations({}); setFailedIds([]); } : open}>
        {gigs ? 'Close gig picker' : 'Log missing gig mileage'}
      </button>
      {gigs && (
        <form onSubmit={save}>
          <fieldset disabled={busy}>
            <legend>Which main-staff gigs did you drive to?</legend>
            <label>Search past gigs <input value={search} onChange={event => setSearch(event.target.value)} /></label>
            <div style={{ maxHeight: '16rem', overflowY: 'auto' }}>
              {visibleGigs.length ? visibleGigs.map(gig => {
                const id = Number(gig.id);
                const checked = selected.includes(id);
                return (
                  <div key={id} style={{ padding: '0.3rem 0' }}>
                    <label style={{ display: 'block' }}>
                    <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 25}
                      onChange={() => setSelected(current => checked ? current.filter(value => value !== id) : [...current, id])} />
                    {' '}{[gig.date, gig.client, gig.event_type || 'Gig', gig.location].filter(Boolean).join(' · ')}
                    {gig.has_work_record && <small> · Work record found</small>}
                    </label>
                    {checked && (
                      <label style={{ display: 'block', marginLeft: '1.4rem' }}>
                        Destination address for {gig.client || gig.event_type || gig.date}
                        <input value={destinations[id] ?? gig.location} maxLength={400}
                          onChange={event => {
                            const address = event.target.value;
                            setDestinations(current => ({ ...current, [id]: address }));
                          }} />
                        {failedIds.includes(id) && <small> Route unavailable. Try the full street address, city, state and ZIP.</small>}
                      </label>
                    )}
                  </div>
                );
              }) : <p>No matching past gigs with mileage to log.</p>}
            </div>
            <label>Starting address <input value={origin} maxLength={400} placeholder="Use my saved address"
              onChange={event => setOrigin(event.target.value)} /></label>
            <button type="submit" disabled={!selected.length}>Log {selected.length || ''} round trips</button>
          </fieldset>
        </form>
      )}
      <p role="status">{busy ? 'Working…' : message}</p>
    </div>
  );
}
