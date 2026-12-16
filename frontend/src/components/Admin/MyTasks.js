import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FaCalendarAlt, FaCheck, FaChevronDown, FaChevronRight, FaClipboardList, FaPlus, FaSearch, FaTrash } from 'react-icons/fa';
import { API_BASE_URL } from '../../apiConfig';
import { TASK_TEAM, taskAssignees, taskOwner } from '../../data/taskTeam.mjs';

const progressLabels = { not_started: 'Not started', in_progress: 'In progress', needs_supervisor: 'In progress - needs supervisor' };
const taskProgress = (task) => task.completed ? 'completed' : (task.progress_status || 'not_started');
const priorityRank = { high: 1, medium: 2, low: 3 };
const numberedTitle = /^[A-Z]*\d+\s*(?:[.)]|[–—-])\s+/i;

function compareTasks(a, b) {
  const order = Number(a.completed) - Number(b.completed)
    || (priorityRank[String(a.priority).toLowerCase()] || 99) - (priorityRank[String(b.priority).toLowerCase()] || 99)
    || String(a.due_date || '9999').localeCompare(String(b.due_date || '9999'));
  if (order) return order;

  const aPrefix = String(a.text || '').match(numberedTitle)?.[0] || '';
  const bPrefix = String(b.text || '').match(numberedTitle)?.[0] || '';
  return aPrefix.localeCompare(bPrefix, undefined, { numeric: true, sensitivity: 'base' });
}
const unassignedCategory = 'Needs reassignment';
const formatDate = (value) => value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('en-US') : 'No due date';

export default function MyTasks() {
  const apiUrl = API_BASE_URL;
  const [tasks, setTasks] = useState([]);
  const [team, setTeam] = useState(TASK_TEAM);
  const [newTask, setNewTask] = useState('');
  const [priority, setPriority] = useState('Medium');
  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState('');
  const [openCategories, setOpenCategories] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [edit, setEdit] = useState({ text: '', priority: 'Medium', dueDate: '', category: '' });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('open');
  const [error, setError] = useState('');
  const [teamError, setTeamError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const fetchTasks = useCallback(async () => {
    try {
      const response = await fetch(`${apiUrl}/tasks`);
      if (!response.ok) throw new Error('Unable to load tasks.');
      const loaded = await response.json();
      if (!Array.isArray(loaded)) throw new Error('Unable to load tasks.');
      setTasks(loaded.map(task => ({ ...task, category: taskOwner(task.category) })));
      setError('');
    } catch (loadError) { setError(loadError.message); }
  }, [apiUrl]);

  useEffect(() => {
    fetchTasks();
    window.addEventListener("ready-tasks", fetchTasks);
    return () => window.removeEventListener("ready-tasks", fetchTasks);
  }, [fetchTasks]);

  useEffect(() => {
    let active = true;
    const loadTeam = async () => {
      try {
        const response = await fetch(`${apiUrl}/api/access/task-assignees`);
        if (!response.ok) throw new Error('Unable to load role-based task teammates.');
        const loaded = await response.json();
        if (!Array.isArray(loaded) || loaded.some(person => !person?.name || !person?.label)) throw new Error('Unable to load role-based task teammates.');
        if (active) { setTeam(taskAssignees(loaded)); setTeamError(''); }
      } catch (loadError) { if (active) setTeamError(loadError.message); }
    };
    loadTeam();
    window.addEventListener('focus', loadTeam);
    return () => { active = false; window.removeEventListener('focus', loadTeam); };
  }, [apiUrl]);

  const assignees = useMemo(() => team.map(person => person.name), [team]);
  const ownerLabel = name => team.find(person => person.name === name)?.label || name;
  const categories = useMemo(() => [
    ...assignees,
    ...(tasks.some((task) => !assignees.includes(String(task.category || '').trim())) ? [unassignedCategory] : []),
  ], [assignees, tasks]);

  const addTask = async () => {
    if (!newTask.trim() || !category) { setError('Enter a task and select who it belongs to.'); return; }
    if (savingRef.current) return;
    savingRef.current = true; setSaving(true);
    try {
      const response = await fetch(`${apiUrl}/tasks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: newTask.trim(), completed: false, priority, dueDate: dueDate || null, category }) });
      if (!response.ok) throw new Error('Unable to add task.');
      const createdTask = await response.json();
      setTasks((current) => [...current, createdTask]);
      setNewTask(''); setPriority('Medium'); setDueDate(''); setCategory(''); setError('');
    } catch (addError) { setError(addError.message); }
    finally { savingRef.current = false; setSaving(false); }
  };

  const patchTask = async (id, changes) => {
    if (savingRef.current) return false;
    savingRef.current = true; setSaving(true);
    try {
      const response = await fetch(`${apiUrl}/tasks/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes) });
      if (!response.ok) throw new Error('Unable to update task.');
      await fetchTasks();
      return true;
    } finally { savingRef.current = false; setSaving(false); }
  };

  const toggleTask = async (task) => { try { await patchTask(task.id, { completed: !task.completed }); } catch (updateError) { setError(updateError.message); } };
  const beginEdit = (task) => { setEditingId(task.id); setEdit({ text: task.text || '', priority: task.priority || 'Medium', dueDate: task.due_date ? String(task.due_date).slice(0, 10) : '', category: assignees.includes(task.category) ? task.category : '' }); };
  const cancelEdit = () => { setEditingId(null); setEdit({ text: '', priority: 'Medium', dueDate: '', category: '' }); };
  const saveEdit = async (id) => { if (!edit.text.trim()) return; if (!assignees.includes(edit.category)) { setError('Select a teammate for this task.'); return; } try { if (await patchTask(id, { text: edit.text.trim(), priority: edit.priority, dueDate: edit.dueDate || null, category: edit.category })) cancelEdit(); } catch (updateError) { setError(updateError.message); } };
  const deleteTask = async (id) => { if (!window.confirm('Delete this task?')) return; try { const response = await fetch(`${apiUrl}/tasks/${id}`, { method: 'DELETE' }); if (!response.ok) throw new Error('Unable to delete task.'); setTasks((current) => current.filter((task) => task.id !== id)); } catch (deleteError) { setError(deleteError.message); } };

  const summary = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return ({
    open: tasks.filter((task) => !task.completed).length,
    high: tasks.filter((task) => !task.completed && String(task.priority).toLowerCase() === 'high').length,
    overdue: tasks.filter((task) => !task.completed && task.due_date && new Date(`${String(task.due_date).slice(0, 10)}T00:00:00`) < today).length,
    completed: tasks.filter((task) => task.completed).length,
    });
  }, [tasks]);

  const dueSoon = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    return tasks.filter((task) => !task.completed && task.due_date).reduce((counts, task) => {
      const due = new Date(`${String(task.due_date).slice(0, 10)}T00:00:00`);
      if (due < today) counts.overdue += 1;
      else if (due <= tomorrow) counts.upcoming += 1;
      return counts;
    }, { overdue: 0, upcoming: 0 });
  }, [tasks]);

  const grouped = useMemo(() => Object.fromEntries(categories.map((name) => [name, tasks.filter((task) => {
    const taskOwner = String(task.category || '').trim();
    if (name === unassignedCategory ? assignees.includes(taskOwner) : taskOwner !== name) return false;
    if (status === 'open' && task.completed) return false;
    if (status === 'completed' && !task.completed) return false;
    if (progressLabels[status] && taskProgress(task) !== status) return false;
    return !search.trim() || String(task.text || '').toLowerCase().includes(search.trim().toLowerCase());
  }).sort(compareTasks)])), [assignees, categories, tasks, search, status]);

  return <main className="tasks-workspace">
    <header className="tasks-header"><div><span className="tasks-kicker">TEAM WORKSPACE</span><h1>Tasks</h1><p>Keep priorities, deadlines, and ownership clear in one place.</p></div></header>
    <section className="tasks-summary">
      <article><span><FaClipboardList /></span><div><small>OPEN</small><strong>{summary.open}</strong></div></article>
      <article className="urgent"><span>!</span><div><small>HIGH PRIORITY</small><strong>{summary.high}</strong></div></article>
      <article className="overdue"><span><FaCalendarAlt /></span><div><small>OVERDUE</small><strong>{summary.overdue}</strong></div></article>
      <article className="complete"><span><FaCheck /></span><div><small>COMPLETED</small><strong>{summary.completed}</strong></div></article>
    </section>

    {(dueSoon.overdue > 0 || dueSoon.upcoming > 0) && <div className="task-due-alert" role="status"><FaCalendarAlt />{' '}
      {dueSoon.overdue > 0 && `${dueSoon.overdue} overdue task${dueSoon.overdue === 1 ? '' : 's'}`}
      {dueSoon.overdue > 0 && dueSoon.upcoming > 0 && ' · '}
      {dueSoon.upcoming > 0 && `${dueSoon.upcoming} due today or tomorrow`}
    </div>}
    <section className="task-create-panel"><div className="task-create-heading"><strong>Add a task</strong><small>Assign it now so it does not get missed.</small></div><div className="task-create-form">
      <input className="task-name-input" value={newTask} onChange={(event) => setNewTask(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && addTask()} placeholder="What needs to be done?" />
      <select value={priority} onChange={(event) => setPriority(event.target.value)}><option>Low</option><option>Medium</option><option>High</option></select>
      <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
      <select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Assign to...</option>{assignees.map((name) => <option key={name} value={name}>{ownerLabel(name)}</option>)}</select>
      <button className="task-add-button" onClick={addTask} disabled={saving}><FaPlus /> {saving ? 'Saving...' : 'Add task'}</button>
    </div>{error && <div className="task-error">{error}</div>}{teamError && <div className="task-error">{teamError}</div>}</section>

    <section className="tasks-board"><div className="tasks-tools"><label><FaSearch /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search tasks..." /></label><select aria-label="Filter tasks by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="open">Open tasks</option><option value="all">All tasks</option>{Object.entries(progressLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="completed">Completed</option></select></div>
      {categories.map((name) => <section key={name} className={`task-category ${openCategories[name] ? 'open' : ''}`}>
        <button className="task-category-header" aria-expanded={Boolean(openCategories[name])} onClick={() => setOpenCategories((current) => ({ ...current, [name]: !current[name] }))}><span>{openCategories[name] ? <FaChevronDown /> : <FaChevronRight />}</span><strong>{ownerLabel(name)}</strong><small>{grouped[name].length} shown</small></button>
        {openCategories[name] && (grouped[name].length ? <ul className="task-list">{grouped[name].map((task) => <li key={task.id} className={`task-row ${task.completed ? 'completed' : ''}`}>
          {editingId === task.id ? <div className="task-edit-form"><input className="task-edit-name" value={edit.text} onChange={(event) => setEdit((current) => ({ ...current, text: event.target.value }))} /><select value={edit.priority} onChange={(event) => setEdit((current) => ({ ...current, priority: event.target.value }))}><option>Low</option><option>Medium</option><option>High</option></select><input type="date" value={edit.dueDate} onChange={(event) => setEdit((current) => ({ ...current, dueDate: event.target.value }))} /><select value={edit.category} onChange={(event) => setEdit((current) => ({ ...current, category: event.target.value }))}><option value="" disabled>Select a teammate...</option>{assignees.map((person) => <option key={person} value={person}>{ownerLabel(person)}</option>)}</select><button onClick={() => saveEdit(task.id)} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button><button onClick={cancelEdit} disabled={saving}>Cancel</button></div> : <div className="task-copy"><strong>{task.text}</strong><div className="task-meta"><span className={`task-priority ${String(task.priority).toLowerCase()}`}>{task.priority}</span><span className="task-due"><FaCalendarAlt /> {formatDate(task.due_date)}</span></div></div>}
          <select className="task-progress" aria-label={`Status for ${task.text}`} value={taskProgress(task)} disabled={saving} onChange={async (event) => { try { await patchTask(task.id, { progress_status: event.target.value }); } catch (updateError) { setError(updateError.message); } }}>
            {Object.entries(progressLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            {task.completed && <option value="completed">Complete</option>}
          </select>
          <label className="task-check" title={task.completed ? 'Mark open' : 'Mark complete'}><input type="checkbox" aria-label={`${task.completed ? 'Reopen' : 'Complete'} ${task.text}`} checked={Boolean(task.completed)} disabled={saving} onChange={() => toggleTask(task)} /><span><FaCheck /></span></label>
          {editingId !== task.id && <button className="task-edit-button" onClick={() => beginEdit(task)}>Edit</button>}
          <button className="task-delete-button" onClick={() => deleteTask(task.id)} title="Delete task"><FaTrash /></button>
        </li>)}</ul> : <div className="task-empty">No tasks match this view.</div>)}
      </section>)}
    </section>
  </main>;
}
