import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getQuotaStatus,
  getRecentPages,
  getTodosByPage,
  updateTodo,
  QuotaExceededError,
  type QuotaStatus,
} from '../../lib/api';

describe('API Client', () => {
  const mockFetch = vi.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = mockFetch;
    mockFetch.mockClear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('getQuotaStatus', () => {
    it('returns quota status on success', async () => {
      const mockQuota: QuotaStatus = {
        quota_type: 'ocr',
        used: 15,
        limit: 30,
        remaining: 15,
        percentage_used: 50,
        is_near_limit: false,
        is_exhausted: false,
        reset_at: '2026-02-01T00:00:00Z',
        period_start: '2026-01-01T00:00:00Z',
      };

      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockQuota),
      });

      const result = await getQuotaStatus('test-token');

      expect(result).toEqual(mockQuota);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/quota/status'),
        expect.objectContaining({
          headers: { Authorization: 'Bearer test-token' },
        })
      );
    });

    it('throws QuotaExceededError on 402 response', async () => {
      const mockQuota: QuotaStatus = {
        quota_type: 'ocr',
        used: 30,
        limit: 30,
        remaining: 0,
        percentage_used: 100,
        is_near_limit: true,
        is_exhausted: true,
        reset_at: '2026-02-01T00:00:00Z',
        period_start: '2026-01-01T00:00:00Z',
      };

      mockFetch.mockResolvedValue({
        ok: false,
        status: 402,
        json: () => Promise.resolve({ detail: { message: 'Quota exceeded', quota: mockQuota } }),
      });

      await expect(getQuotaStatus('test-token')).rejects.toThrow(QuotaExceededError);
    });

    it('throws a plain error on 402 without a detail.quota body', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 402,
        json: () => Promise.resolve({ quota: { used: 30 } }),
      });

      const promise = getQuotaStatus('test-token');
      await expect(promise).rejects.toThrow('Quota exceeded');
      await expect(promise).rejects.not.toBeInstanceOf(QuotaExceededError);
    });

    it('exposes the backend quota on the thrown error', async () => {
      const quota = { used: 30, limit: 30, is_exhausted: true };
      mockFetch.mockResolvedValue({
        ok: false,
        status: 402,
        json: () => Promise.resolve({ detail: { message: 'x', quota } }),
      });

      await expect(getQuotaStatus('t')).rejects.toMatchObject({ quota });
    });

    it('throws generic error on 500 response', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('Internal Server Error'),
      });

      await expect(getQuotaStatus('test-token')).rejects.toThrow('Internal Server Error');
    });

    it('includes bearer token in request', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
      });

      await getQuotaStatus('my-auth-token');

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer my-auth-token',
          }),
        })
      );
    });
  });

  describe('QuotaExceededError', () => {
    it('stores quota information', () => {
      const quota: QuotaStatus = {
        quota_type: 'ocr',
        used: 30,
        limit: 30,
        remaining: 0,
        percentage_used: 100,
        is_near_limit: true,
        is_exhausted: true,
        reset_at: '2026-02-01T00:00:00Z',
        period_start: '2026-01-01T00:00:00Z',
      };

      const error = new QuotaExceededError(quota);

      expect(error.message).toBe('Quota exceeded');
      expect(error.name).toBe('QuotaExceededError');
      expect(error.quota).toEqual(quota);
    });

    it('is instance of Error', () => {
      const quota: QuotaStatus = {
        quota_type: 'ocr',
        used: 30,
        limit: 30,
        remaining: 0,
        percentage_used: 100,
        is_near_limit: true,
        is_exhausted: true,
        reset_at: '2026-02-01T00:00:00Z',
        period_start: '2026-01-01T00:00:00Z',
      };

      const error = new QuotaExceededError(quota);

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(QuotaExceededError);
    });
  });

  describe('getRecentPages', () => {
    it('sends cursor, limit, folder and today_start', async () => {
      const body = { items: [], next_cursor: null, today_count: 0, first_sync: null };
      mockFetch.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(body) });
      const todayStart = new Date(2026, 10, 16, 0, 0);

      const result = await getRecentPages('tok', { cursor: 'c1', limit: 30, folder: 'f1', todayStart });

      expect(result).toEqual(body);
      const url = String(mockFetch.mock.calls[0][0]);
      expect(url).toContain('/pages/recent?');
      const params = new URL(url).searchParams;
      expect(params.get('cursor')).toBe('c1');
      expect(params.get('limit')).toBe('30');
      expect(params.get('folder')).toBe('f1');
      expect(params.get('today_start')).toBe(todayStart.toISOString());
    });

    it('omits parameters that are not given', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) });
      await getRecentPages('tok', {});
      expect(String(mockFetch.mock.calls[0][0])).not.toContain('cursor=');
      expect(String(mockFetch.mock.calls[0][0])).not.toContain('today_start=');
    });
  });
  describe('todos', () => {
    it('getTodosByPage sends status, folder, limit and cursor', async () => {
      const body = { groups: [], counts: { open: 0, done: 0, pages: 0 }, next_cursor: null };
      mockFetch.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(body) });
      const result = await getTodosByPage('tok', { status: 'open', folder: 'f1', limit: 30, cursor: 'c1' });
      expect(result).toEqual(body);
      const url = String(mockFetch.mock.calls[0][0]);
      expect(url).toContain('/todos/by-page?');
      const params = new URL(url).searchParams;
      expect(params.get('status')).toBe('open');
      expect(params.get('folder')).toBe('f1');
      expect(params.get('limit')).toBe('30');
      expect(params.get('cursor')).toBe('c1');
    });

    it('getTodosByPage omits parameters that are not given', async () => {
      mockFetch.mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) });
      await getTodosByPage('tok', { status: 'done', folder: null });
      const url = String(mockFetch.mock.calls[0][0]);
      expect(url).toContain('status=done');
      expect(url).not.toContain('folder=');
      expect(url).not.toContain('cursor=');
    });

    it('updateTodo PATCHes completed', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ id: 5, completed: true }),
      });
      const result = await updateTodo('tok', 5, { completed: true });
      expect(result).toEqual({ id: 5, completed: true });
      const [url, init] = mockFetch.mock.calls[0];
      expect(String(url)).toContain('/todos/5');
      expect(init.method).toBe('PATCH');
      expect(init.body).toBe('{"completed":true}');
    });
  });
});
