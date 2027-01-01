import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  getDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  documentId,
  type DocumentData,
  type QueryDocumentSnapshot,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import type { Schedule, Bookmark } from '@/types/database';
import { ACTIVE_REMINDER_STATES, newReminder, reminderFor } from '@watchmarks/shared/reminders';
import { normalizeBookmark } from '@/services/bookmarkNormalizer';

type ScheduleWithBookmark = Schedule & { bookmarks: Bookmark };

function getUid(): string {
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  return user.uid;
}

function schedulesCol(uid: string) {
  return collection(db, 'users', uid, 'schedules');
}

async function batchAttachBookmarks(uid: string, schedules: Schedule[]): Promise<ScheduleWithBookmark[]> {
  if (schedules.length === 0) return [];
  const bookmarkIds = [...new Set(schedules.map((s) => s.bookmark_id))];
  const CHUNK = 30;
  const bookmarkMap = new Map<string, Bookmark>();
  for (let i = 0; i < bookmarkIds.length; i += CHUNK) {
    const chunk = bookmarkIds.slice(i, i + CHUNK);
    const bq = query(collection(db, 'users', uid, 'bookmarks'), where(documentId(), 'in', chunk));
    try {
      const bSnap = await getDocs(bq);
      bSnap.docs.forEach((d) => {
        bookmarkMap.set(d.id, normalizeBookmark(d.id, d.data()));
      });
    } catch (err) {
      console.error(`[schedules] Failed to fetch bookmark chunk starting at index ${i}:`, err);
    }
  }
  return schedules
    .filter((s) => {
      if (bookmarkMap.has(s.bookmark_id)) return true;
      console.warn(
        `Schedule ${s.id} skipped: associated bookmark ${s.bookmark_id} not found`,
      );
      return false;
    })
    .map((s) => ({ ...s, bookmarks: bookmarkMap.get(s.bookmark_id)! }));
}

function docToSchedule(
  snap: QueryDocumentSnapshot<DocumentData> | DocumentSnapshot<DocumentData>,
): Schedule {
  return { id: snap.id, ...snap.data() } as Schedule;
}

export const scheduleService = {
  /**
   * Get all schedules for the current user
   */
  async getSchedules(): Promise<ScheduleWithBookmark[]> {
    const uid = getUid();
    const q = query(schedulesCol(uid), orderBy('scheduled_for', 'asc'));
    const snap = await getDocs(q);
    return batchAttachBookmarks(uid, snap.docs.map(docToSchedule));
  },

  /**
   * Get upcoming schedules
   */
  async getUpcomingSchedules(lim = 10): Promise<ScheduleWithBookmark[]> {
    const uid = getUid();
    const now = new Date().toISOString();
    const q = query(
      schedulesCol(uid),
      where('state', '==', 'scheduled'),
      where('scheduled_for', '>=', now),
      orderBy('scheduled_for', 'asc'),
      limit(lim),
    );
    const snap = await getDocs(q);
    return batchAttachBookmarks(uid, snap.docs.map(docToSchedule));
  },

  /** Every reminder that was not cancelled, live. */
  watchActive(onItems: (items: Schedule[]) => void): () => void {
    return onSnapshot(query(schedulesCol(getUid()), where('state', 'in', [...ACTIVE_REMINDER_STATES])),
      (snap) => onItems(snap.docs.map(docToSchedule)),
      (error) => console.error('[schedules] Reminders are not live', error));
  },

  async getActive(): Promise<Schedule[]> {
    const snap = await getDocs(query(schedulesCol(getUid()), where('state', 'in', [...ACTIVE_REMINDER_STATES])));
    return snap.docs.map(docToSchedule);
  },

  /** Changes the reminder an item already has, or adds one. */
  async setReminder(bookmarkId: string, watchAt: Date, offsetMinutes: number): Promise<Schedule> {
    const existing = reminderFor(await this.getActive(), bookmarkId);
    if (existing) {
      return this.updateSchedule(existing.id, { scheduled_for: watchAt.toISOString(), reminder_offset_minutes: offsetMinutes, state: 'scheduled' });
    }
    const data = newReminder(getUid(), bookmarkId, watchAt, offsetMinutes);
    return { id: (await addDoc(schedulesCol(getUid()), data)).id, ...data };
  },

  async removeReminders(bookmarkId: string): Promise<void> {
    const mine = (await this.getActive()).filter((item) => item.bookmark_id === bookmarkId);
    await Promise.all(mine.map((item) => this.deleteSchedule(item.id)));
  },

  /**
   * Get schedule by ID
   */
  async getSchedule(id: string): Promise<ScheduleWithBookmark> {
    const uid = getUid();
    const snap = await getDoc(doc(db, 'users', uid, 'schedules', id));
    if (!snap.exists()) throw new Error('Schedule not found');
    const [result] = await batchAttachBookmarks(uid, [docToSchedule(snap)]);
    if (!result) throw new Error(`Bookmark not found for schedule ${id}`);
    return result;
  },

  /**
   * Create a new schedule
   */
  async createSchedule(schedule: {
    bookmark_id: string;
    scheduled_for: string;
    reminder_offset_minutes?: number;
    recurrence_type?: string;
  }): Promise<Schedule> {
    const uid = getUid();
    const now = new Date().toISOString();
    const data = {
      ...schedule,
      user_id: uid,
      reminder_offset_minutes: schedule.reminder_offset_minutes ?? 60,
      state: 'scheduled',
      created_at: now,
      updated_at: now,
    };
    const ref = await addDoc(schedulesCol(uid), data);
    return { id: ref.id, ...data } as Schedule;
  },

  /**
   * Update a schedule
   */
  async updateSchedule(id: string, updates: Partial<Schedule>): Promise<Schedule> {
    const uid = getUid();
    const ref = doc(db, 'users', uid, 'schedules', id);
    await updateDoc(ref, { ...updates, updated_at: new Date().toISOString() });
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error(`Schedule ${id} not found after update`);
    return docToSchedule(snap);
  },

  /**
   * Delete a schedule
   */
  async deleteSchedule(id: string): Promise<void> {
    const uid = getUid();
    await deleteDoc(doc(db, 'users', uid, 'schedules', id));
  },

  /**
   * Cancel a schedule
   */
  async cancelSchedule(id: string): Promise<Schedule> {
    return this.updateSchedule(id, { state: 'cancelled' });
  },

  /**
   * Snooze a schedule
   */
  async snoozeSchedule(id: string, snoozeMinutes: number): Promise<Schedule> {
    if (snoozeMinutes <= 0) throw new Error('snoozeMinutes must be a positive number');
    const uid = getUid();
    const snap = await getDoc(doc(db, 'users', uid, 'schedules', id));
    if (!snap.exists()) throw new Error('Schedule not found');
    const schedule = docToSchedule(snap);
    const newScheduledFor = new Date(schedule.scheduled_for);
    newScheduledFor.setMinutes(newScheduledFor.getMinutes() + snoozeMinutes);
    return this.updateSchedule(id, {
      scheduled_for: newScheduledFor.toISOString(),
      state: 'snoozed',
    });
  },

  /**
   * Get schedules for today
   */
  async getTodaySchedules(): Promise<ScheduleWithBookmark[]> {
    const uid = getUid();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const q = query(
      schedulesCol(uid),
      where('state', '==', 'scheduled'),
      where('scheduled_for', '>=', today.toISOString()),
      where('scheduled_for', '<', tomorrow.toISOString()),
      orderBy('scheduled_for', 'asc'),
    );
    const snap = await getDocs(q);
    return batchAttachBookmarks(uid, snap.docs.map(docToSchedule));
  },

  /**
   * Get schedules that were missed (scheduled_for < today, still in 'scheduled' state)
   */
  async getMissedSchedules(): Promise<ScheduleWithBookmark[]> {
    const uid = getUid();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const q = query(
      schedulesCol(uid),
      where('state', '==', 'scheduled'),
      where('scheduled_for', '<', today.toISOString()),
      orderBy('scheduled_for', 'desc'),
      limit(10),
    );
    const snap = await getDocs(q);
    return batchAttachBookmarks(uid, snap.docs.map(docToSchedule));
  },

  /**
   * Get schedules for this week
   */
  async getThisWeekSchedules(): Promise<ScheduleWithBookmark[]> {
    const uid = getUid();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);

    const q = query(
      schedulesCol(uid),
      where('state', '==', 'scheduled'),
      where('scheduled_for', '>=', today.toISOString()),
      where('scheduled_for', '<', nextWeek.toISOString()),
      orderBy('scheduled_for', 'asc'),
    );
    const snap = await getDocs(q);
    return batchAttachBookmarks(uid, snap.docs.map(docToSchedule));
  },
};
