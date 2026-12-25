import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import Select from 'react-select';
import { Modal, ModalBody, Spinner } from 'reactstrap';
import { RootState } from '@/slices';
import DeleteModal from '@/Components/Common/DeleteModal';
import {
  EvaluationAdminChangePayload,
  EvaluationMinusPoint,
  EvaluationRow,
  EvaluationSubmissionPayload,
} from '@/types/evaluation/evaluation.types';
import {
  fetchEvaluationSummary,
  fetchEvaluationEmployees,
  fetchEvaluationMinusPoints,
  saveEvaluationAdminChanges,
  saveEvaluationQuestion,
  saveEvaluationSubmissions,
  toggleEvaluationLock,
  toggleEvaluationQuestion,
  removeEvaluationQuestion,
} from '@/slices/evaluation/evaluationThunk';
import { clearList } from '@/slices/evaluation/evaluationSlice';
import toastService from '@/services/toastService';
import { useAuthStore } from '@/store/useAuthStore';
import { getNumericEmployeeId, isAdminUser } from '@/helpers/userHelper';
import EvaluationQuestionModal from '../EvaluationQuestionModal';
import EvaluationCommentModal, { WeekNote } from '../EvaluationCommentModal';
import './evaluation.css';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** This question always sorts last among the active questions (as in the old screen). */
const SPECIAL_QUESTION = 'did you go above and beyond this week? explain?';

type Option = { value: number; label: string };

/** Local (unsaved) change for one question in one week */
interface CellEdit {
  answer?: boolean;
  note?: WeekNote;
  /** Admin unchecked a saved checked point: 'yes' = also give a -1 minus point, 'no' = uncheck only */
  minus?: 'yes' | 'no';
  /** The minus point endpoint already saved this cell's uncheck / re-check (do not send it again) */
  minusSaved?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Week n of a month = the nth Monday of the month through that Friday
 * (e.g. October 2026: 05-09, 12-16, 19-23, 26-30). Always 4 weeks.
 */
const weekRange = (year: number, month: number, week: number): string => {
  const d = new Date(year, month - 1, 1);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * (week - 1));
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 4);
  const fmt = (x: Date) => `${pad(x.getDate())} ${SHORT_MONTHS[x.getMonth()]}`;
  return `${fmt(start)} - ${fmt(end)}`;
};

/**
 * The week whose evaluation window is open right now: from that week's Friday 00:00
 * through the following Monday 23:59:59 (same rule as the old Angular screen). Null if none.
 */
// const evaluationWindowWeek = (year: number, month: number): number | null => {
//   const now = new Date();
//   const first = new Date(year, month - 1, 1);
//   while (first.getDay() !== 1) first.setDate(first.getDate() + 1);
//   for (let w = 0; w < 4; w++) {
//     const friday = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * w + 4, 0, 0, 0, 0);
//     const mondayEnd = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() + 3, 23, 59, 59, 999);
//     if (now >= friday && now <= mondayEnd) return w + 1;
//   }
//   return null;
// };



const evaluationWindowWeek = (year: number, month: number): number | null => {
  const now = new Date();
  const first = new Date(year, month - 1, 1);
  while (first.getDay() !== 1) first.setDate(first.getDate() + 1);
  for (let w = 0; w < 4; w++) {
    const monday = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * w, 0, 0, 0, 0);
    const friday = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * w + 4, 0, 0, 0, 0);
    const mondayEnd = new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() + 3, 23, 59, 59, 999);
    // 1. Inside standard Friday 00:00 -> Monday 23:59:59 window for this week
    if (now >= friday && now <= mondayEnd) return w + 1;
    // 2. Current month week 1 active on its starting Monday if before the Friday
    if (w === 0 && now >= monday && now <= mondayEnd && now.getDay() === 1) return 1;
  }
  return null;
};

const selectStyles = {
  control: (base: any, state: any) => ({
    ...base,
    minHeight: 40,
    fontSize: 13,
    borderRadius: 8,
    borderColor: state.isFocused ? '#0b4d9c' : '#d1d5db',
    boxShadow: state.isFocused ? '0 0 0 3px rgba(11, 77, 156, 0.12)' : 'none',
    '&:hover': { borderColor: '#0b4d9c' },
  }),
  menuPortal: (base: any) => ({ ...base, zIndex: 9999 }),
  option: (base: any, state: any) => ({
    ...base,
    fontSize: 13,
    backgroundColor: state.isSelected ? '#0b4d9c' : state.isFocused ? '#eaf1fb' : '#fff',
    color: state.isSelected ? '#fff' : '#334155',
  }),
  placeholder: (base: any) => ({ ...base, color: '#94a3b8' }),
};

const EvaluationList: React.FC = () => {
  document.title = 'Evaluation | HO Tracker';

  const dispatch = useDispatch<any>();
  const now = new Date();
  const { user, profileInfo } = useAuthStore();
  const loggedInEmployeeId = getNumericEmployeeId(profileInfo, user);
  // Admin: all employees + question management + lock. Others (e.g. Ancillary Staff): own evaluation only.
  const isAdmin = isAdminUser(profileInfo);

  const { list, loading, saving, employeeList, minusList, minusError } = useSelector(
    (state: RootState) => (state as any).Evaluation
  );

  // Filter selections
  const [employeeId, setEmployeeId] = useState<number | null>(null);
  const [month, setMonth] = useState<number | null>(now.getMonth() + 1);
  const [year, setYear] = useState<number | null>(now.getFullYear());

  // Filters applied by the last Search (drive the table, week dates and saving)
  const [applied, setApplied] = useState<{ employeeId: number; month: number; year: number } | null>(null);

  // Unsaved weekly changes, keyed `${questionId}-${week}`
  const [edits, setEdits] = useState<Record<string, CellEdit>>({});

  // Global Additional Points / Comment (saved on Week 4 of the first row, like the old screen)
  const [additionalPoints, setAdditionalPoints] = useState<string>('');
  const [additionalComment, setAdditionalComment] = useState<string>('');

  // Add / Edit question modal
  const [questionModal, setQuestionModal] = useState(false);
  const [editing, setEditing] = useState<EvaluationRow | null>(null);

  // Comment modal
  const [noteTarget, setNoteTarget] = useState<{ row: EvaluationRow; week: number } | null>(null);

  // Delete modal
  const [deleteModal, setDeleteModal] = useState(false);
  const [selectedDeleteId, setSelectedDeleteId] = useState<number | null>(null);

  // Minus point popup (admin unchecks a saved checked point)
  const [minusTarget, setMinusTarget] = useState<{ row: EvaluationRow; week: number } | null>(null);

  const [hasSearched, setHasSearched] = useState(false);

  const employeeOptions: Option[] = useMemo(
    () => (employeeList || []).map((e: any) => ({ value: e.id, label: e.name })),
    [employeeList]
  );
  const monthOptions: Option[] = useMemo(
    () => MONTHS.map((m, i) => ({ value: i + 1, label: m })),
    []
  );
  // Next year down to five years back (as in the old screen)
  const yearOptions: Option[] = useMemo(() => {
    const y = new Date().getFullYear();
    return Array.from({ length: 7 }, (_, i) => ({ value: y + 1 - i, label: String(y + 1 - i) }));
  }, []);

  const load = useCallback(
    (f: { employeeId: number; month: number; year: number }) => {
      setEdits({});
      setApplied(f);
      setHasSearched(true);
      dispatch(fetchEvaluationMinusPoints({ employeeId: f.employeeId, evalYear: f.year, evalMonth: f.month }));
      return dispatch(
        fetchEvaluationSummary({ employeeId: f.employeeId, evalYear: f.year, evalMonth: f.month })
      );
    },
    [dispatch]
  );

  // Admin: load the employee list, then open on the logged-in employee for the current month.
  // Others: no list - open straight on their own evaluation.
  useEffect(() => {
    dispatch(clearList());
    if (isAdmin) dispatch(fetchEvaluationEmployees());
  }, [dispatch, isAdmin]);

  const [autoLoaded, setAutoLoaded] = useState(false);
  useEffect(() => {
    if (autoLoaded) return;
    if (isAdmin) {
      if (!employeeList || employeeList.length === 0) return;
      setAutoLoaded(true);
      if (loggedInEmployeeId && employeeList.some((e: any) => e.id === loggedInEmployeeId)) {
        setEmployeeId(loggedInEmployeeId);
        load({ employeeId: loggedInEmployeeId, month: now.getMonth() + 1, year: now.getFullYear() });
      }
    } else if (loggedInEmployeeId) {
      setAutoLoaded(true);
      setEmployeeId(loggedInEmployeeId);
      load({ employeeId: loggedInEmployeeId, month: now.getMonth() + 1, year: now.getFullYear() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeList, autoLoaded, loggedInEmployeeId, isAdmin, load]);

  const reload = () => {
    if (applied) load(applied);
  };

  const handleSearch = () => {
    const emp = isAdmin ? employeeId : loggedInEmployeeId;
    if (!emp || !month || !year) {
      toastService.error('Please select employee, month, and year.');
      return;
    }
    load({ employeeId: emp, month, year });
  };

  /**
   * Visibility (same rule as the old screen): active questions always show; a deactivated
   * question shows only while the selected month is on or before its deactivation month.
   * Order: active first (the "go above and beyond" question last), then deactivated newest first.
   */
  const rows: EvaluationRow[] = useMemo(() => {
    const all: EvaluationRow[] = list || [];
    if (!applied) return all;

    const visible = all.filter((r) => {
      if (r.isActive || !r.deactivatedAt) return true;
      const d = new Date(r.deactivatedAt);
      if (isNaN(d.getTime())) return true;
      const deY = d.getFullYear();
      const deM = d.getMonth() + 1;
      return applied.year < deY || (applied.year === deY && applied.month <= deM);
    });

    return [...visible].sort((a, b) => {
      const aSpecial = a.questionText.trim().toLowerCase() === SPECIAL_QUESTION;
      const bSpecial = b.questionText.trim().toLowerCase() === SPECIAL_QUESTION;
      if (a.isActive && !b.isActive) return -1;
      if (!a.isActive && b.isActive) return 1;
      if (a.isActive && b.isActive) {
        if (aSpecial) return 1;
        if (bSpecial) return -1;
      }
      if (!a.isActive && !b.isActive) {
        const aT = a.deactivatedAt ? new Date(a.deactivatedAt).getTime() : 0;
        const bT = b.deactivatedAt ? new Date(b.deactivatedAt).getTime() : 0;
        return bT - aT;
      }
      return 0;
    });
  }, [list, applied]);

  const isLocked = rows.some((r) => r.isLocked);
  // The lock only stops the employee - admins can still edit answers, comments and points.
  const readOnly = isLocked && !isAdmin;

  // ---- access rules (non-admin) ---------------------------------------------
  // Past month: read-only. Future month: blocked. Current month: only inside a week's
  // Friday-to-Monday window, and only that week is editable. Admins can edit any week.
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth() + 1;
  const isPastMonth =
    !!applied && (applied.year < todayYear || (applied.year === todayYear && applied.month < todayMonth));
  const isFutureMonth =
    !!applied && (applied.year > todayYear || (applied.year === todayYear && applied.month > todayMonth));
  const windowWeek = applied ? evaluationWindowWeek(applied.year, applied.month) : null;
  const activeWeek = isAdmin ? windowWeek : isPastMonth ? null : windowWeek;
  const accessAllowed = isAdmin || !applied ? true : isPastMonth ? true : isFutureMonth ? false : activeWeek !== null;
  const canEditWeek = (week: number) => isAdmin || activeWeek === week;
  const dirtyCount = Object.keys(edits).length;

  // Additional points / comment saved with the list (Week 4 of the first visible row)
  const savedPoints = rows.length > 0 ? rows[0].weeks[3].additionalPoints : null;
  const savedComment = rows.length > 0 ? rows[0].weeks[3].additionalComment || '' : '';

  // Reset on each fetch (keyed on `loading`, not `list`) so toggling the lock keeps unsaved points
  useEffect(() => {
    setAdditionalPoints(savedPoints === null || savedPoints === undefined ? '' : String(savedPoints));
    setAdditionalComment(savedComment);
  }, [savedPoints, savedComment, loading]);

  const additionalChanged =
    additionalPoints !== (savedPoints === null || savedPoints === undefined ? '' : String(savedPoints)) ||
    additionalComment.trim() !== savedComment.trim();

  // ---- weekly cell helpers -------------------------------------------------
  const cellKey = (row: EvaluationRow, week: number) => `${row.questionId}-${week}`;

  const cellAnswer = (row: EvaluationRow, week: number): boolean => {
    const e = edits[cellKey(row, week)];
    if (e && e.answer !== undefined) return e.answer;
    return row.weeks[week - 1].answer === true;
  };

  const cellComment = (row: EvaluationRow, week: number): string => {
    const e = edits[cellKey(row, week)];
    if (e && e.note) return e.note.comment;
    return row.weeks[week - 1].comment || '';
  };

  const setAnswer = (row: EvaluationRow, week: number, value: boolean) => {
    setEdits((prev) => ({
      ...prev,
      [cellKey(row, week)]: { ...prev[cellKey(row, week)], answer: value, minus: undefined, minusSaved: undefined },
    }));
  };

  // Admin unchecking a saved checked point: ask about a -1 minus point first (Cancel keeps it checked).
  const handleAnswerChange = (row: EvaluationRow, week: number, value: boolean) => {
    const saved = row.weeks[week - 1];
    if (isAdmin && !value && saved.answer === true && Number(saved.id || 0) > 0) {
      setMinusTarget({ row, week });
      return;
    }
    setAnswer(row, week, value);
  };

  // Yes = uncheck and -1, No = uncheck only. Saved on Submit Evaluation.
  const applyMinusDecision = (giveMinus: boolean) => {
    if (!minusTarget) return;
    const { row, week } = minusTarget;
    setEdits((prev) => ({
      ...prev,
      [cellKey(row, week)]: { ...prev[cellKey(row, week)], answer: false, minus: giveMinus ? 'yes' : 'no', minusSaved: undefined },
    }));
    setMinusTarget(null);
  };

  // ---- minus points ----------------------------------------------------------
  // Saved active minus points of one point (question + week)
  const savedCellMinus = (row: EvaluationRow, week: number): number =>
    ((minusList || []) as EvaluationMinusPoint[])
      .filter((m) => m.questionId === row.questionId && m.weekOfMonth === week)
      .reduce((sum, m) => sum + Number(m.points || 0), 0);

  // Minus points of one point once the unsaved admin change is saved (same rules as the API)
  const cellMinus = (row: EvaluationRow, week: number): number => {
    const saved = savedCellMinus(row, week);
    const e = edits[cellKey(row, week)];
    if (!isAdmin || !e || e.minusSaved || Number(row.weeks[week - 1].id || 0) === 0) return saved;
    if (e.answer === true) return 0; // admin re-check cancels the penalty
    if (e.answer === false && e.minus === 'yes') return saved > 0 ? saved : 1; // only one active per point
    return saved;
  };

  const openComment = (row: EvaluationRow, week: number) => {
    if (readOnly) {
      toastService.error('This month is locked by admin. You cannot add or edit comments.');
      return;
    }
    if (!canEditWeek(week)) {
      toastService.error('This week is locked. You can only edit during its Friday to Monday window.');
      return;
    }
    if (!row.isActive) return;
    setNoteTarget({ row, week });
  };

  const applyComment = (note: WeekNote) => {
    if (!noteTarget) return;
    const { row, week } = noteTarget;
    setEdits((prev) => ({
      ...prev,
      [cellKey(row, week)]: { ...prev[cellKey(row, week)], note },
    }));
    setNoteTarget(null);
  };

  // ---- submit evaluation -----------------------------------------------------
  const handleSubmitEvaluation = async () => {
    if (readOnly) {
      toastService.error('This evaluation month is locked by the admin. You cannot submit changes.');
      return;
    }
    if (!applied) {
      toastService.error('Please select employee, month and year before saving.');
      return;
    }
    if (dirtyCount === 0 && !(isAdmin && additionalChanged)) {
      toastService.info('No changes to save.');
      return;
    }
    // Re-check routing needs the saved minus points; never save without them.
    if (minusError) {
      toastService.error('Minus points could not be loaded. Please reload the page before saving.');
      return;
    }

    const today = new Date();
    const updatedDate = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
    const firstRow = rows[0];
    const points = additionalPoints.trim() === '' ? null : Number(additionalPoints);

    const payload: EvaluationSubmissionPayload[] = [];
    rows.forEach((row) => {
      [1, 2, 3, 4].forEach((week) => {
        // Additional points/comment live only on Week 4 of the first row
        if (!canEditWeek(week)) return;
        const isExtraCell = isAdmin && week === 4 && row.questionId === firstRow.questionId;
        if (!edits[cellKey(row, week)] && !(isExtraCell && additionalChanged)) return;
        payload.push({
          id: Number(row.weeks[week - 1].id || 0),
          employeeId: applied.employeeId,
          questionId: row.questionId,
          answer: cellAnswer(row, week),
          comment: cellComment(row, week),
          evalYear: applied.year,
          evalMonth: applied.month,
          weekOfMonth: week,
          additionalPoints: isExtraCell ? points : null,
          additionalComment: isExtraCell ? additionalComment.trim() : '',
          updatedDate,
        });
      });
    });

    if (payload.length === 0) {
      toastService.error('None of the modifications are within an active week window.');
      return;
    }

    // Admin uncheck of a saved checked point (Yes / No) and admin re-check of a penalised point are saved
    // first by the minus point endpoint (one transaction). Their cells stay in the normal save for comments.
    const adminChanges: EvaluationAdminChangePayload[] = [];
    const adminChangeKeys: string[] = [];
    if (isAdmin) {
      rows.forEach((row) => {
        [1, 2, 3, 4].forEach((week) => {
          const e = edits[cellKey(row, week)];
          const submissionId = Number(row.weeks[week - 1].id || 0);
          if (!e || e.minusSaved || submissionId === 0) return;
          if (e.answer === false && e.minus) {
            adminChanges.push({ submissionId, newAnswer: false, applyMinusPoint: e.minus === 'yes' });
            adminChangeKeys.push(cellKey(row, week));
          } else if (e.answer === true && savedCellMinus(row, week) > 0) {
            adminChanges.push({ submissionId, newAnswer: true, applyMinusPoint: false });
            adminChangeKeys.push(cellKey(row, week));
          }
        });
      });
    }

    try {
      if (adminChanges.length > 0) {
        await dispatch(saveEvaluationAdminChanges(adminChanges)).unwrap();
        // Saved: mark these cells so a retry (if the normal save below fails) does not send them again.
        setEdits((prev) => {
          const next = { ...prev };
          adminChangeKeys.forEach((k) => {
            if (next[k]) next[k] = { ...next[k], minus: undefined, minusSaved: true };
          });
          return next;
        });
        dispatch(fetchEvaluationMinusPoints({ employeeId: applied.employeeId, evalYear: applied.year, evalMonth: applied.month }));
      }
      await dispatch(saveEvaluationSubmissions(payload)).unwrap();
      if (!isAdmin) {
        toastService.info('This evaluation can be accessed only from Friday to Monday at midnight.');
      }
      reload();
    } catch {
      // error toast shown by the thunk
    }
  };

  // ---- summary: checked answers per week (visible rows) + additional points - minus points ---
  const weekTotals = [1, 2, 3, 4].map((week) =>
    rows.reduce((sum, row) => sum + (cellAnswer(row, week) ? 1 : 0), 0)
  );
  // All active minus points of the month, adjusted for unsaved admin changes on the visible points
  const minusPoints =
    ((minusList || []) as EvaluationMinusPoint[]).reduce((sum, m) => sum + Number(m.points || 0), 0) +
    rows.reduce(
      (sum, row) =>
        sum + [1, 2, 3, 4].reduce((s, week) => s + cellMinus(row, week) - savedCellMinus(row, week), 0),
      0
    );
  const grandTotal = weekTotals.reduce((x, y) => x + y, 0) + Number(additionalPoints || 0) - minusPoints;

  // ---- lock ------------------------------------------------------------------
  const handleToggleLock = async (checked: boolean) => {
    if (!applied) return;
    try {
      await dispatch(
        toggleEvaluationLock({
          employeeId: applied.employeeId,
          evalYear: applied.year,
          evalMonth: applied.month,
          isLocked: checked,
          lockedBy: loggedInEmployeeId || null,
        })
      ).unwrap();
    } catch {
      // error toast shown by the thunk
    }
  };

  // ---- question actions ----------------------------------------------------
  const openAdd = () => {
    if (!employeeId) {
      toastService.error('Please select an employee first.');
      return;
    }
    setEditing(null);
    setQuestionModal(true);
  };

  const handleSubmitQuestion = async (questionText: string) => {
    const target = editing ? applied?.employeeId ?? employeeId : employeeId;
    if (!target) return;
    try {
      await dispatch(
        saveEvaluationQuestion({
          id: editing ? editing.questionId : 0,
          employeeId: target,
          questionText,
          isActive: editing ? editing.isActive : true,
          deactivatedAt: editing ? editing.deactivatedAt : null,
        })
      ).unwrap();
      setQuestionModal(false);
      load(
        applied && editing
          ? applied
          : { employeeId: target, month: month || now.getMonth() + 1, year: year || now.getFullYear() }
      );
    } catch {
      // error toast shown by the thunk
    }
  };

  const handleToggleQuestion = async (row: EvaluationRow) => {
    const action = row.isActive ? 'deactivate' : 'activate';
    if (!window.confirm(`Are you sure you want to ${action} this question?`)) return;
    try {
      await dispatch(toggleEvaluationQuestion(row.questionId)).unwrap();
      reload();
    } catch {
      // error toast shown by the thunk
    }
  };

  const handleConfirmDelete = async () => {
    if (!selectedDeleteId) return;
    try {
      await dispatch(removeEvaluationQuestion(selectedDeleteId)).unwrap();
      reload();
    } finally {
      setDeleteModal(false);
      setSelectedDeleteId(null);
    }
  };

  const appliedEmployeeName =
    employeeOptions.find((o) => o.value === applied?.employeeId)?.label || '';
  const activeQuestionCount = rows.filter((r) => r.isActive).length;

  return (
    <React.Fragment>
      <div className="task-list-page-container">
        <div className="evaluation-page">
          {/* Page header */}
          <div className="page-header-box evaluation-header">
            <div className="evaluation-heading">
              <span className="evaluation-heading-icon">
                <i className="mdi mdi-clipboard-check-outline"></i>
              </span>
              <div>
                <h1 className="page-title-main">Monthly Evaluation Summary</h1>
                <p className="breadcrumb-nav-custom mt-1">
                  {applied
                    ? [appliedEmployeeName, `${MONTHS[applied.month - 1]} ${applied.year}`]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Review and score weekly performance questions'}
                </p>
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="tracker-card evaluation-filter-card">
            <div className="tracker-card-body">
              <div className="row g-3 align-items-end">
                {isAdmin && (
                <div className="col-lg-4 col-md-12">
                  <label className="evaluation-filter-label">
                    <i className="mdi mdi-account-outline"></i> Employee
                  </label>
                  <Select
                    options={employeeOptions}
                    value={employeeOptions.find((o) => o.value === employeeId) || null}
                    onChange={(o) => setEmployeeId((o as Option | null)?.value ?? null)}
                    placeholder="Select Employee"
                    menuPortalTarget={document.body}
                    menuPosition="fixed"
                    styles={selectStyles}
                  />
                </div>
                )}
                <div className={isAdmin ? 'col-lg-3 col-md-6' : 'col-lg-5 col-md-6'}>
                  <label className="evaluation-filter-label">
                    <i className="mdi mdi-calendar-month-outline"></i> Month
                  </label>
                  <Select
                    options={monthOptions}
                    value={monthOptions.find((o) => o.value === month) || null}
                    onChange={(o) => setMonth((o as Option | null)?.value ?? null)}
                    isClearable
                    placeholder="Select Month"
                    menuPortalTarget={document.body}
                    menuPosition="fixed"
                    styles={selectStyles}
                  />
                </div>
                <div className={isAdmin ? 'col-lg-3 col-md-6' : 'col-lg-5 col-md-6'}>
                  <label className="evaluation-filter-label">
                    <i className="mdi mdi-calendar-outline"></i> Year
                  </label>
                  <Select
                    options={yearOptions}
                    value={yearOptions.find((o) => o.value === year) || null}
                    onChange={(o) => setYear((o as Option | null)?.value ?? null)}
                    isClearable
                    placeholder="Select Year"
                    menuPortalTarget={document.body}
                    menuPosition="fixed"
                    styles={selectStyles}
                  />
                </div>
                <div className="col-lg-2 col-md-12">
                  <button
                    type="button"
                    className="btn-form-action-save evaluation-search-btn"
                    onClick={handleSearch}
                    disabled={loading}
                  >
                    {loading ? (
                      <Spinner size="sm" />
                    ) : (
                      <>
                        <i className="mdi mdi-magnify"></i> Search
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Add Question - sits above the Weekly Questions section */}
          {isAdmin && (
            <div className="evaluation-toolbar">
              <button type="button" className="btn-task-add-new evaluation-add-btn" onClick={openAdd}>
                <i className="mdi mdi-plus"></i> Add Question
              </button>
            </div>
          )}

          {/* Restricted (non-admin outside the Friday-Monday window / future month) */}
          {!accessAllowed && (
            <div className="tracker-card evaluation-restricted">
              <div className="tracker-card-body">
                <i className="mdi mdi-lock-clock"></i>
                <h4>Access Restricted</h4>
                <p>
                  The <strong>evaluation form</strong> is accessible only from{' '}
                  <strong>Friday</strong> to <strong>Monday midnight</strong>.
                </p>
                <p className="evaluation-restricted-tip">
                  Tip: set a reminder every Friday to complete your evaluation before access is
                  restricted. You can still review past months using the filters above.
                </p>
              </div>
            </div>
          )}

          {/* Empty / no-data states */}
          {accessAllowed && rows.length === 0 && (
            <div className="tracker-card evaluation-empty-card">
              <div className="tracker-card-body">
                {loading ? (
                  <>
                    <Spinner color="primary" />
                    <p>Loading evaluation...</p>
                  </>
                ) : hasSearched ? (
                  <>
                    <i className="mdi mdi-clipboard-text-off-outline"></i>
                    <h5>{isAdmin ? 'No evaluation for this user' : 'No evaluation found'}</h5>
                    <p>
                      {isAdmin
                        ? `${appliedEmployeeName || 'This user'} has no evaluation questions for ${
                            applied ? `${MONTHS[applied.month - 1]} ${applied.year}` : 'the selected month'
                          }. Use Add Question to create one.`
                        : 'There are no evaluation questions for the selected month and year.'}
                    </p>
                  </>
                ) : (
                  <>
                    <i className="mdi mdi-clipboard-search-outline"></i>
                    <h5>Select an employee</h5>
                    <p>Choose an employee, month and year, then press Search.</p>
                  </>
                )}
              </div>
            </div>
          )}

          {accessAllowed && rows.length > 0 && (
            <>
              {/* Questions table */}
              <div className="tracker-card evaluation-table-card">
                <div className="evaluation-card-head">
                  <div>
                    <h5>Weekly Questions</h5>
                    <span>
                      {activeQuestionCount} active · {rows.length - activeQuestionCount} deactivated
                    </span>
                  </div>
                  <span className={`evaluation-state-chip ${isLocked ? 'locked' : 'open'}`}>
                    <i className={`mdi ${isLocked ? 'mdi-lock-outline' : 'mdi-lock-open-variant-outline'}`}></i>
                    {isLocked ? 'Locked' : 'Open'}
                  </span>
                </div>

                <div className="evaluation-table-wrap">
                  <table className="evaluation-table">
                    <thead>
                      <tr>
                        <th className="text-start">Question</th>
                        {[1, 2, 3, 4].map((w) => (
                          <th key={w} className={activeWeek === w ? 'is-current' : ''}>
                            <span className="evaluation-week-name">Week {w}</span>
                            {applied && (
                              <span className="evaluation-week-range">
                                {weekRange(applied.year, applied.month, w)}
                              </span>
                            )}
                            {activeWeek === w && <span className="evaluation-week-now">Open now</span>}
                          </th>
                        ))}
                        {isAdmin && <th>Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr
                          key={row.questionId}
                          className={`${row.isActive ? '' : 'evaluation-inactive'} ${isAdmin ? 'is-admin-row' : ''}`}
                        >
                          <td className="evaluation-question">
                            <div className="evaluation-question-inner">
                              <span className="evaluation-no">{index + 1}</span>
                              <div>
                                <div className="evaluation-question-text">{row.questionText}</div>
                                {!row.isActive && row.deactivatedAt && (
                                  <span className="evaluation-deactivated">
                                    Deactivated on {row.deactivatedAt.substring(0, 10)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          {[1, 2, 3, 4].map((week) => (
                            <td
                              key={week}
                              className={`evaluation-week ${activeWeek === week ? 'is-current' : ''} ${
                                !canEditWeek(week) ? 'is-blurred' : ''
                              }`}
                            >
                              <div className="evaluation-week-cell">
                                <input
                                  type="checkbox"
                                  checked={cellAnswer(row, week)}
                                  disabled={readOnly || !row.isActive || !canEditWeek(week)}
                                  onChange={(e) => handleAnswerChange(row, week, e.target.checked)}
                                />
                                <button
                                  type="button"
                                  className={`evaluation-comment-btn ${cellComment(row, week) ? 'has-note' : ''}`}
                                  title={
                                    readOnly
                                      ? 'Evaluation locked by admin'
                                      : cellComment(row, week) || 'Add comment'
                                  }
                                  onClick={() => openComment(row, week)}
                                >
                                  <i
                                    className={`mdi ${
                                      cellComment(row, week)
                                        ? 'mdi-comment-text'
                                        : 'mdi-comment-outline'
                                    }`}
                                  ></i>
                                </button>
                              </div>
                            </td>
                          ))}
                          {isAdmin && (
                          <td className="evaluation-actions">
                            <button
                              type="button"
                              className="evaluation-action-btn edit"
                              title="Edit Question"
                              onClick={() => {
                                setEditing(row);
                                setQuestionModal(true);
                              }}
                            >
                              <i className="mdi mdi-pencil-outline"></i>
                            </button>
                            <button
                              type="button"
                              className={`evaluation-action-btn ${row.isActive ? 'power-on' : 'power-off'}`}
                              title={row.isActive ? 'Deactivate Question' : 'Activate Question'}
                              disabled={saving}
                              onClick={() => handleToggleQuestion(row)}
                            >
                              <i className="mdi mdi-power"></i>
                            </button>
                            <button
                              type="button"
                              className="evaluation-action-btn remove"
                              title="Delete Question"
                              onClick={() => {
                                setSelectedDeleteId(row.questionId);
                                setDeleteModal(true);
                              }}
                            >
                              <i className="mdi mdi-trash-can-outline"></i>
                            </button>
                          </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Lock + additional points (admin) */}
              {isAdmin && (
              <div className="evaluation-options">
                <div className="evaluation-option">
                  <span className="evaluation-option-icon lock">
                    <i className="mdi mdi-lock-outline"></i>
                  </span>
                  <div className="evaluation-option-body">
                    <label htmlFor="evaluationLock">Lock Evaluation for this Employee</label>
                    <div className="form-check form-switch">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="evaluationLock"
                        checked={isLocked}
                        disabled={saving}
                        onChange={(e) => handleToggleLock(e.target.checked)}
                      />
                      <span className="evaluation-switch-text">{isLocked ? 'Locked' : 'Unlocked'}</span>
                    </div>
                  </div>
                </div>

                <div className="evaluation-option">
                  <span className="evaluation-option-icon points">
                    <i className="mdi mdi-star-outline"></i>
                  </span>
                  <div className="evaluation-option-body">
                    <label htmlFor="evaluationPoints">Additional Points</label>
                    <input
                      id="evaluationPoints"
                      type="number"
                      className="form-control"
                      placeholder="0"
                      value={additionalPoints}
                      onChange={(e) => setAdditionalPoints(e.target.value)}
                    />
                  </div>
                </div>

                <div className="evaluation-option">
                  <span className="evaluation-option-icon minus">
                    <i className="mdi mdi-minus-circle-outline"></i>
                  </span>
                  <div className="evaluation-option-body">
                    <label htmlFor="evaluationMinusPoints">Minus Points</label>
                    <input
                      id="evaluationMinusPoints"
                      type="number"
                      className="form-control"
                      value={minusError ? '' : minusPoints}
                      placeholder={minusError ? 'Not loaded' : undefined}
                      title="Given when unchecking a wrong point. Subtracted from the Week Total."
                      readOnly
                      disabled
                    />
                  </div>
                </div>

                <div className="evaluation-option">
                  <span className="evaluation-option-icon comment">
                    <i className="mdi mdi-comment-text-outline"></i>
                  </span>
                  <div className="evaluation-option-body">
                    <label htmlFor="evaluationPointsComment">Additional Point Comment</label>
                    <textarea
                      id="evaluationPointsComment"
                      className="form-control"
                      rows={1}
                      placeholder="Write comment..."
                      value={additionalComment}
                      onChange={(e) => setAdditionalComment(e.target.value)}
                    />
                  </div>
                </div>
              </div>
              )}

              {/* Submit */}
              <div className="evaluation-submit-row">
                <button
                  type="button"
                  className="btn-form-action-save evaluation-submit-btn"
                  disabled={saving}
                  onClick={handleSubmitEvaluation}
                >
                  {saving ? (
                    <>
                      <Spinner size="sm" className="me-2 text-white" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <i className="mdi mdi-check-circle-outline"></i> Submit Evaluation
                    </>
                  )}
                </button>
                {(dirtyCount > 0 || (isAdmin && additionalChanged)) && (
                  <span className="evaluation-unsaved">
                    <i className="mdi mdi-circle-medium"></i> Unsaved changes
                  </span>
                )}
              </div>

              {/* Summary tiles */}
              <div className="evaluation-summary">
                <h5 className="evaluation-summary-title">
                  <i className="mdi mdi-chart-box-outline"></i> Monthly Evaluation Summary
                </h5>
                <div className={`evaluation-tiles ${!isAdmin ? 'with-extra' : ''}`}>
                  {weekTotals.map((t, i) => (
                    <div key={i} className={`evaluation-tile week-${i + 1}`}>
                      <span className="evaluation-tile-label">Week {i + 1}</span>
                      <span className="evaluation-tile-value">{t}</span>
                    </div>
                  ))}
                  {/* Non-admin: read-only Additional Points and Minus Points (admins see the cards above) */}
                  {!isAdmin && (
                    <>
                      <div className="evaluation-tile additional">
                        <span className="evaluation-tile-label">Additional Points</span>
                        <span className="evaluation-tile-value">{Number(additionalPoints || 0)}</span>
                      </div>
                      <div className="evaluation-tile minus">
                        <span className="evaluation-tile-label">Minus Points</span>
                        <span className="evaluation-tile-value">{minusError ? '—' : minusPoints}</span>
                      </div>
                    </>
                  )}
                  <div className="evaluation-tile total">
                    <span className="evaluation-tile-label">Week Total</span>
                    <span className="evaluation-tile-value">{minusError ? '—' : grandTotal}</span>
                  </div>
                </div>
                {minusError && (
                  <div className="alert alert-danger mt-3 mb-0 d-flex align-items-center gap-2" role="alert">
                    <i className="mdi mdi-alert-circle-outline"></i>
                    <span>
                      Minus points could not be loaded ({minusError}), so the Week Total is not shown.
                      Please reload the page.
                    </span>
                    <button type="button" className="btn btn-sm btn-outline-danger ms-auto" onClick={reload}>
                      Reload
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Add / Edit Question Modal */}
        <EvaluationQuestionModal
          isOpen={questionModal}
          questionId={editing ? editing.questionId : 0}
          initialText={editing ? editing.questionText : ''}
          saving={saving}
          onClose={() => setQuestionModal(false)}
          onSubmit={handleSubmitQuestion}
        />

        {/* Comment Modal */}
        <EvaluationCommentModal
          isOpen={!!noteTarget}
          weekLabel={noteTarget ? `Week ${noteTarget.week}` : ''}
          value={{
            comment: noteTarget ? cellComment(noteTarget.row, noteTarget.week) : '',
            additionalPoints: null,
            additionalComment: '',
          }}
          readOnly={readOnly}
          onClose={() => setNoteTarget(null)}
          onApply={applyComment}
        />

        {/* Delete Confirmation Modal */}
        <DeleteModal
          show={deleteModal}
          onDeleteClick={handleConfirmDelete}
          onCloseClick={() => setDeleteModal(false)}
          loading={saving}
        />

        {/* Minus Point Modal (admin unchecks a saved checked point) - same reactstrap Modal markup as DeleteModal */}
        <Modal isOpen={!!minusTarget} toggle={() => setMinusTarget(null)} centered>
          <div className="modal-content">
            <ModalBody className="px-4 py-5 text-center">
              <button
                type="button"
                onClick={() => setMinusTarget(null)}
                className="btn-close position-absolute end-0 top-0 m-3"
                aria-label="Close"
              ></button>
              <div className="avatar-sm mb-4 mx-auto text-danger">
                <div
                  className="d-flex align-items-center justify-content-center bg-danger bg-opacity-10 rounded-circle mx-auto"
                  style={{ width: '60px', height: '60px', fontSize: '28px' }}
                >
                  <i className="mdi mdi-minus-circle-outline"></i>
                </div>
              </div>
              <h5 className="mb-2">Minus Point</h5>
              <p className="text-muted font-size-15 mb-4">
                Do you want to give a -1 minus point for this wrong evaluation?
              </p>

              <div className="d-flex gap-2 justify-content-center mb-0">
                <button type="button" className="btn btn-danger px-4" onClick={() => applyMinusDecision(true)}>
                  Yes
                </button>
                <button type="button" className="btn btn-primary px-4" onClick={() => applyMinusDecision(false)}>
                  No
                </button>
                <button type="button" className="btn btn-secondary px-4" onClick={() => setMinusTarget(null)}>
                  Cancel
                </button>
              </div>
            </ModalBody>
          </div>
        </Modal>
      </div>
    </React.Fragment>
  );
};

export default EvaluationList;
