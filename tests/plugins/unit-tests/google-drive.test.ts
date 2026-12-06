/**
 * Unit tests for GoogleDrivePluginExecutor — 9 actions
 */

/*
 * PROD-1b.3: every logger call is recorded, so the share guard's cases can
 * prove no address or Google error body reaches a log line. Only
 * `createLogger` is replaced; the module's other exports stay real.
 */
const mockLogged: Array<{ level: string; args: unknown[] }> = [];
jest.mock('@/lib/logger', () => {
  const actual = jest.requireActual('@/lib/logger');
  const make = (): Record<string, unknown> => {
    const logger: Record<string, unknown> = {};
    for (const level of ['trace', 'debug', 'info', 'warn', 'error', 'fatal']) {
      logger[level] = (...args: unknown[]) => mockLogged.push({ level, args });
    }
    logger.child = () => logger;
    return logger;
  };
  return { ...actual, createLogger: () => make() };
});

import { GoogleDrivePluginExecutor } from '@/lib/server/google-drive-plugin-executor';
import { SHARE_REFUSED_MESSAGE } from '@/lib/email/recipientAllowList';
import { createTestExecutor, expectSuccessResult, expectErrorResult, expectFetchCalledWith } from '../common/test-helpers';
import { mockFetchSuccess, mockFetchError, mockFetchSequence, restoreFetch, getAllFetchCalls } from '../common/mock-fetch';
import { runStandardErrorScenarios } from '../common/error-scenarios';
import { createMockUserConnections } from '../common/mock-user-connections';
import { createMockConnection } from '../common/mock-connection';
import { createTestPluginManager } from '../common/mock-plugin-manager';
import * as fs from 'fs';
import * as path from 'path';

const PLUGIN_KEY = 'google-drive';
const USER_ID = 'test-user-id';

describe('GoogleDrivePluginExecutor', () => {
  let executor: any;

  beforeAll(async () => {
    const ctx = await createTestExecutor(GoogleDrivePluginExecutor, PLUGIN_KEY);
    executor = ctx.executor;
  });

  afterEach(() => {
    restoreFetch();
  });

  describe('[smoke]', () => {
    // ---- list_files ----
    describe('list_files', () => {
      it('should list files via Drive API', async () => {
        mockFetchSuccess({
          files: [{ id: 'f1', name: 'Doc1', mimeType: 'application/pdf' }],
          nextPageToken: null,
        });

        const result = await executor.executeAction(USER_ID, 'list_files', {});

        expectSuccessResult(result);
        expect(result.data.files).toHaveLength(1);
        expectFetchCalledWith('drive/v3/files');
      });
    });

    // ---- search_files ----
    describe('search_files', () => {
      it('should search files with query parameter', async () => {
        mockFetchSuccess({
          files: [{ id: 'f2', name: 'Report.docx', mimeType: 'application/msword' }],
        });

        const result = await executor.executeAction(USER_ID, 'search_files', {
          query: "name contains 'Report'",
        });

        expectSuccessResult(result);
        expect(result.data.file_count).toBe(1);
      });
    });

    // ---- get_file_metadata ----
    describe('get_file_metadata', () => {
      it('should return detailed file metadata', async () => {
        mockFetchSuccess({
          id: 'file-meta-1',
          name: 'Presentation.pptx',
          mimeType: 'application/vnd.google-apps.presentation',
          size: '1048576',
          createdTime: '2026-01-01T00:00:00Z',
          modifiedTime: '2026-03-01T00:00:00Z',
          webViewLink: 'https://docs.google.com/presentation/d/file-meta-1',
        });

        const result = await executor.executeAction(USER_ID, 'get_file_metadata', {
          file_id: 'file-meta-1',
        });

        expectSuccessResult(result);
        expect(result.data.file_name).toBe('Presentation.pptx');
        expect(result.data.file_type).toBe('presentation');
      });
    });

    // ---- read_file_content ----
    describe('read_file_content', () => {
      it('should read file content (Google Doc export)', async () => {
        mockFetchSequence([
          // Metadata call
          { body: { id: 'gdoc-1', name: 'Notes.doc', mimeType: 'application/vnd.google-apps.document', size: '500' } },
          // Export call
          { body: 'Exported plain text content' },
        ]);

        const result = await executor.executeAction(USER_ID, 'read_file_content', {
          file_id: 'gdoc-1',
        });

        expectSuccessResult(result);
        expect(result.data.file_name).toBe('Notes.doc');
      });
    });

    // ---- download_file ----
    describe('download_file', () => {
      it('should download binary file bytes as base64 (not .text())', async () => {
        const pdfBytes = Buffer.from('%PDF-1.4\n0xDE 0xAD 0xBE 0xEF fake invoice bytes', 'utf-8');
        mockFetchSequence([
          // Metadata call
          { body: { id: 'pdf-1', name: 'invoice.pdf', mimeType: 'application/pdf', size: String(pdfBytes.length) } },
          // Binary download call (alt=media)
          { body: pdfBytes },
        ]);

        const result = await executor.executeAction(USER_ID, 'download_file', {
          file_id: 'pdf-1',
        });

        expectSuccessResult(result);
        expect(result.data.file_id).toBe('pdf-1');
        expect(result.data.filename).toBe('invoice.pdf');
        expect(result.data.mimeType).toBe('application/pdf');
        // content is base64 of the RAW bytes, and round-trips back exactly
        expect(result.data.content).toBe(pdfBytes.toString('base64'));
        expect(Buffer.from(result.data.content, 'base64').equals(pdfBytes)).toBe(true);
      });

      it('should reject native Google files (no downloadable bytes)', async () => {
        // Only the metadata call happens — the native-file guard throws before download
        mockFetchSuccess({ id: 'gdoc-1', name: 'Notes', mimeType: 'application/vnd.google-apps.document', size: '500' });

        const result = await executor.executeAction(USER_ID, 'download_file', {
          file_id: 'gdoc-1',
        });

        expectErrorResult(result, 'native Google');
      });
    });

    // ---- get_folder_contents ----
    describe('get_folder_contents', () => {
      it('should list folder items separated into folders and files', async () => {
        mockFetchSuccess({
          files: [
            { id: 'f1', name: 'SubFolder', mimeType: 'application/vnd.google-apps.folder' },
            { id: 'f2', name: 'File.txt', mimeType: 'text/plain' },
          ],
        });

        const result = await executor.executeAction(USER_ID, 'get_folder_contents', {
          folder_id: 'root',
        });

        expectSuccessResult(result);
        expect(result.data.folder_count).toBe(1);
        expect(result.data.file_count).toBe(1);
      });
    });

    // ---- upload_file ----
    describe('upload_file', () => {
      it('should upload file via multipart endpoint', async () => {
        mockFetchSuccess({
          id: 'uploaded-1',
          name: 'upload.txt',
          mimeType: 'text/plain',
          size: '100',
          webViewLink: 'https://drive.google.com/file/d/uploaded-1/view',
        });

        const result = await executor.executeAction(USER_ID, 'upload_file', {
          file_name: 'upload.txt',
          file_content: Buffer.from('Hello').toString('base64'),
          mime_type: 'text/plain',
        });

        expectSuccessResult(result);
        expect(result.data.file_id).toBe('uploaded-1');
        expectFetchCalledWith('upload/drive/v3/files', 'POST');
      });
    });

    // ---- create_folder ----
    describe('create_folder', () => {
      it('should create a folder with correct MIME type', async () => {
        mockFetchSuccess({
          id: 'folder-new',
          name: 'New Folder',
          mimeType: 'application/vnd.google-apps.folder',
        });

        const result = await executor.executeAction(USER_ID, 'create_folder', {
          folder_name: 'New Folder',
        });

        expectSuccessResult(result);
        expect(result.data.folder_id).toBe('folder-new');
        expectFetchCalledWith('drive/v3/files', 'POST');
      });
    });

    // ---- get_or_create_folder ----
    describe('get_or_create_folder', () => {
      it('should return existing folder when found', async () => {
        mockFetchSuccess({
          files: [{ id: 'existing-folder', name: 'Projects', webViewLink: 'https://link' }],
        });

        const result = await executor.executeAction(USER_ID, 'get_or_create_folder', {
          folder_name: 'Projects',
        });

        expectSuccessResult(result);
        expect(result.data.created).toBe(false);
        expect(result.data.folder_id).toBe('existing-folder');
      });
    });

    // ---- share_file ----
    describe('share_file', () => {
      it('should create permission and return share info', async () => {
        mockFetchSequence([
          // Create permission
          { body: { id: 'perm-1' } },
          // getFileMetadata call
          {
            body: {
              id: 'shared-file',
              name: 'Shared.doc',
              mimeType: 'text/plain',
              webViewLink: 'https://drive.google.com/file/d/shared-file/view',
            },
          },
        ]);

        const result = await executor.executeAction(USER_ID, 'share_file', {
          file_id: 'shared-file',
          permission_type: 'anyone',
          role: 'reader',
        });

        expectSuccessResult(result);
        expect(result.data.permission_id).toBe('perm-1');
      });
    });
  });

  describe('[full]', () => {
    // ---- search_files empty result ----
    describe('search_files', () => {
      it('should return empty result when nothing found', async () => {
        mockFetchSuccess({ files: [] });

        const result = await executor.executeAction(USER_ID, 'search_files', {
          query: "name contains 'NonExistent'",
        });

        expectSuccessResult(result);
        expect(result.data.file_count).toBe(0);
      });
    });

    // ---- get_file_metadata error ----
    describe('get_file_metadata', () => {
      it('should handle 400 error response', async () => {
        mockFetchError(400, JSON.stringify({
          error: { code: 400, message: 'Invalid file ID format', status: 'INVALID_ARGUMENT' },
        }));

        const result = await executor.executeAction(USER_ID, 'get_file_metadata', {
          file_id: 'bad-id!!!',
        });

        expectErrorResult(result);
      });
    });

    // ---- get_or_create_folder create path ----
    describe('get_or_create_folder', () => {
      it('should create folder when not found', async () => {
        mockFetchSequence([
          // Search returns empty
          { body: { files: [] } },
          // Create folder
          { body: { id: 'new-folder', name: 'Projects', mimeType: 'application/vnd.google-apps.folder' } },
        ]);

        const result = await executor.executeAction(USER_ID, 'get_or_create_folder', {
          folder_name: 'Projects',
        });

        expectSuccessResult(result);
        expect(result.data.created).toBe(true);
      });
    });

    // ---- P3-T2: Standard error scenarios ----
    runStandardErrorScenarios(
      () => executor,
      GoogleDrivePluginExecutor,
      PLUGIN_KEY,
      'list_files',
      {}
    );

    // ---- P3-T3: Malformed response tests ----
    describe('malformed responses', () => {
      it('handles response missing files field', async () => {
        mockFetchSuccess({});
        const result = await executor.executeAction(USER_ID, 'list_files', {});
        expect(result).toBeDefined();
      });

      it('handles null response body', async () => {
        mockFetchSuccess(null);
        const result = await executor.executeAction(USER_ID, 'list_files', {});
        expect(result).toBeDefined();
      });
    });

    // ---- P3-T4: Authentication edge cases ----
    describe('authentication edge cases', () => {
      it('handles empty access_token', async () => {
        const ctx = await createTestExecutor(GoogleDrivePluginExecutor, PLUGIN_KEY, {
          access_token: '',
        });
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });
        const result = await ctx.executor.executeAction(USER_ID, 'list_files', {});
        expectErrorResult(result);
      });
    });
  });

  // ---- read_file_content: real PDF text extraction (WP-57 #2) ----
  describe('read_file_content — PDF text extraction', () => {
    const fixturePath = path.join(process.cwd(), 'tests', 'plugins', 'fixtures', 'Invoice677931.pdf');
    const run = fs.existsSync(fixturePath) ? it : it.skip;

    run('extracts real text from a PDF (not corrupted binary)', async () => {
      const pdfBytes = fs.readFileSync(fixturePath);
      mockFetchSequence([
        // Metadata call (mimeType drives the PDF text-extraction branch)
        { body: { id: 'pdf-1', name: 'Invoice677931.pdf', mimeType: 'application/pdf', size: String(pdfBytes.length) } },
        // alt=media binary download
        { body: pdfBytes },
      ]);

      const result = await executor.executeAction(USER_ID, 'read_file_content', { file_id: 'pdf-1' });

      expectSuccessResult(result);
      expect(result.data.mime_type).toBe('application/pdf');
      expect(result.data.export_format).toBe('text/plain');
      // Real extracted text — contains the invoice number, NOT UTF-8-mangled binary.
      expect(result.data.content.length).toBeGreaterThan(0);
      expect(result.data.content).toContain('677931');
    }, 30000);
  });

  // ---- Drive URL → ID normalization (WP-57 2B) ----
  // Users paste full Drive/Docs URLs where actions expect a bare ID. The executor
  // normalises url-shaped id params (folder_id/file_id/parent_folder_id) before use.
  describe('Drive URL → ID normalization', () => {
    it('list_files: extracts the folder ID from a pasted folder URL', async () => {
      mockFetchSuccess({ files: [{ id: 'f1', name: 'Invoice.pdf', mimeType: 'application/pdf' }] });

      await executor.executeAction(USER_ID, 'list_files', {
        folder_id: 'https://drive.google.com/drive/u/0/folders/1Wszlm9qgqPVQyHYp1lWmlkipRFLVQLAk',
      });

      const call = getAllFetchCalls().find(c => c.url.includes('drive/v3/files'));
      expect(call).toBeDefined();
      // URLSearchParams encodes spaces as '+'; normalise before asserting.
      const decoded = decodeURIComponent(call!.url).replace(/\+/g, ' ');
      // The bare ID reaches the query; the raw URL does not leak into it.
      expect(decoded).toContain("'1Wszlm9qgqPVQyHYp1lWmlkipRFLVQLAk' in parents");
      expect(decoded).not.toContain('drive.google.com');
    });

    it('get_file_metadata: extracts the file ID from a /file/d/<id>/view link', async () => {
      mockFetchSuccess({ id: '1AbC_dEf-123', name: 'Doc.pdf', mimeType: 'application/pdf', size: '10' });

      await executor.executeAction(USER_ID, 'get_file_metadata', {
        file_id: 'https://drive.google.com/file/d/1AbC_dEf-123/view?usp=sharing',
      });

      const call = getAllFetchCalls().find(c => c.url.includes('drive/v3/files'));
      expect(call).toBeDefined();
      expect(call!.url).toContain('1AbC_dEf-123');
      expect(call!.url).not.toContain('https%3A');
    });

    it('passes a bare ID through unchanged', async () => {
      mockFetchSuccess({ files: [] });

      await executor.executeAction(USER_ID, 'list_files', {
        folder_id: '1TAUlds9R8r2lznDszbOwovpdM0cN7aFK',
      });

      const call = getAllFetchCalls().find(c => c.url.includes('drive/v3/files'));
      const decoded = decodeURIComponent(call!.url).replace(/\+/g, ' ');
      expect(decoded).toContain("'1TAUlds9R8r2lznDszbOwovpdM0cN7aFK' in parents");
    });
  });

  // ==========================================================================
  // Phase 1 file-management actions: move_file, rename_file, copy_file,
  // delete_file (trash-by-default), revoke_access.
  // ==========================================================================
  describe('Phase 1 file-management actions', () => {
    // ---- move_file ----
    describe('[smoke] move_file', () => {
      it('moves a file: GET live parents then PATCH addParents/removeParents', async () => {
        mockFetchSequence([
          // GET current parents
          { body: { id: 'file-1', name: 'Report.docx', parents: ['old-folder'] } },
          // PATCH move result
          { body: { id: 'file-1', name: 'Report.docx', parents: ['target-folder'], webViewLink: 'https://drive.google.com/file/d/file-1/view' } },
        ]);

        const result = await executor.executeAction(USER_ID, 'move_file', {
          file_id: 'file-1',
          target_folder_id: 'target-folder',
        });

        expectSuccessResult(result);
        expect(result.data.moved).toBe(true);
        expect(result.data.previous_parents).toEqual(['old-folder']);
        expect(result.data.parents).toEqual(['target-folder']);

        // The PATCH carries the computed add/remove parents.
        const patchCall = getAllFetchCalls().find(c => (c.options?.method || 'GET').toUpperCase() === 'PATCH');
        expect(patchCall).toBeDefined();
        const decoded = decodeURIComponent(patchCall!.url);
        expect(decoded).toContain('addParents=target-folder');
        expect(decoded).toContain('removeParents=old-folder');
      });
    });

    describe('[full] move_file', () => {
      it('is an idempotent no-op when the file is already solely in the target (moved:false, no PATCH)', async () => {
        // Only the GET-parents call happens; the file is already in the target.
        mockFetchSuccess({ id: 'file-1', name: 'Report.docx', parents: ['target-folder'] });

        const result = await executor.executeAction(USER_ID, 'move_file', {
          file_id: 'file-1',
          target_folder_id: 'target-folder',
        });

        expectSuccessResult(result);
        expect(result.data.moved).toBe(false);

        const calls = getAllFetchCalls();
        expect(calls).toHaveLength(1); // GET only — no PATCH churn
        expect(calls.every(c => (c.options?.method || 'GET').toUpperCase() !== 'PATCH')).toBe(true);
      });

      it('handles 404 file-not-found', async () => {
        mockFetchError(404, { error: { code: 404, message: 'File not found' } });

        const result = await executor.executeAction(USER_ID, 'move_file', {
          file_id: 'missing',
          target_folder_id: 'target-folder',
        });

        expectErrorResult(result);
      });

      it('handles 401 auth_failed (on the live-parents fetch)', async () => {
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });

        const result = await executor.executeAction(USER_ID, 'move_file', {
          file_id: 'file-1',
          target_folder_id: 'target-folder',
        });

        expectErrorResult(result);
      });

      it('rejects missing target_folder_id (invalid input)', async () => {
        const result = await executor.executeAction(USER_ID, 'move_file', {
          file_id: 'file-1',
        });

        expectErrorResult(result);
      });
    });

    // ---- rename_file ----
    describe('[smoke] rename_file', () => {
      it('renames a file and reports previous_name', async () => {
        mockFetchSequence([
          // GET current name
          { body: { id: 'file-2', name: 'Old Name.docx' } },
          // PATCH rename result
          { body: { id: 'file-2', name: 'New Name.docx', webViewLink: 'https://drive.google.com/file/d/file-2/view' } },
        ]);

        const result = await executor.executeAction(USER_ID, 'rename_file', {
          file_id: 'file-2',
          new_name: 'New Name.docx',
        });

        expectSuccessResult(result);
        expect(result.data.file_name).toBe('New Name.docx');
        expect(result.data.previous_name).toBe('Old Name.docx');

        const patchCall = getAllFetchCalls().find(c => (c.options?.method || 'GET').toUpperCase() === 'PATCH');
        expect(patchCall).toBeDefined();
        expect(patchCall!.options?.body).toContain('New Name.docx');
      });
    });

    describe('[full] rename_file', () => {
      it('handles 403 permission_denied', async () => {
        mockFetchError(403, { error: { code: 403, message: 'The user does not have sufficient permissions' } });

        const result = await executor.executeAction(USER_ID, 'rename_file', {
          file_id: 'file-2',
          new_name: 'New Name.docx',
        });

        expectErrorResult(result);
      });

      it('handles 401 auth_failed', async () => {
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });

        const result = await executor.executeAction(USER_ID, 'rename_file', {
          file_id: 'file-2',
          new_name: 'New Name.docx',
        });

        expectErrorResult(result);
      });

      it('rejects missing new_name (invalid input)', async () => {
        const result = await executor.executeAction(USER_ID, 'rename_file', {
          file_id: 'file-2',
        });

        expectErrorResult(result);
      });
    });

    // ---- copy_file ----
    describe('[smoke] copy_file', () => {
      it('copies a file and returns a NEW id distinct from the source', async () => {
        mockFetchSuccess({
          id: 'new-copy-id',
          name: 'Copy of Report.docx',
          mimeType: 'application/vnd.google-apps.document',
          parents: ['target-folder'],
          webViewLink: 'https://drive.google.com/file/d/new-copy-id/view',
        });

        const result = await executor.executeAction(USER_ID, 'copy_file', {
          file_id: 'source-id',
          new_name: 'Copy of Report.docx',
          target_folder_id: 'target-folder',
        });

        expectSuccessResult(result);
        expect(result.data.file_id).toBe('new-copy-id');
        expect(result.data.source_file_id).toBe('source-id');
        expect(result.data.file_id).not.toBe(result.data.source_file_id);
        expectFetchCalledWith('files/source-id/copy', 'POST');
      });
    });

    describe('[full] copy_file', () => {
      it('handles 404 source-not-found', async () => {
        mockFetchError(404, { error: { code: 404, message: 'File not found' } });

        const result = await executor.executeAction(USER_ID, 'copy_file', {
          file_id: 'missing',
        });

        expectErrorResult(result);
      });

      it('handles 401 auth_failed', async () => {
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });

        const result = await executor.executeAction(USER_ID, 'copy_file', {
          file_id: 'source-id',
        });

        expectErrorResult(result);
      });

      it('rejects missing file_id (invalid input)', async () => {
        const result = await executor.executeAction(USER_ID, 'copy_file', {
          new_name: 'Copy of Report.docx',
        });

        expectErrorResult(result);
      });
    });

    // ---- delete_file (trash-by-default) ----
    describe('[smoke] delete_file', () => {
      it('trashes a file: returns trashed:true + restorable:true', async () => {
        mockFetchSuccess({ id: 'trash-me', name: 'Old Draft.docx', trashed: true });

        const result = await executor.executeAction(USER_ID, 'delete_file', {
          file_id: 'trash-me',
        });

        expectSuccessResult(result);
        expect(result.data.trashed).toBe(true);
        expect(result.data.restorable).toBe(true);
      });

      it('TRASH-NOT-DELETE: issues a PATCH {trashed:true} and NEVER a hard DELETE', async () => {
        mockFetchSuccess({ id: 'trash-me', name: 'Old Draft.docx', trashed: true });

        await executor.executeAction(USER_ID, 'delete_file', {
          file_id: 'trash-me',
        });

        const calls = getAllFetchCalls();
        const fileCall = calls.find(c => c.url.includes('drive/v3/files/trash-me'));
        expect(fileCall).toBeDefined();
        // The mutation is a trash update...
        expect((fileCall!.options?.method || 'GET').toUpperCase()).toBe('PATCH');
        expect(fileCall!.options?.body).toContain('"trashed":true');
        // ...and no hard DELETE is ever issued.
        const hardDelete = calls.find(c => (c.options?.method || 'GET').toUpperCase() === 'DELETE');
        expect(hardDelete).toBeUndefined();
      });
    });

    describe('[full] delete_file', () => {
      it('handles 404 file-not-found', async () => {
        mockFetchError(404, { error: { code: 404, message: 'File not found' } });

        const result = await executor.executeAction(USER_ID, 'delete_file', {
          file_id: 'missing',
        });

        expectErrorResult(result);
      });

      it('handles 401 auth_failed', async () => {
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });

        const result = await executor.executeAction(USER_ID, 'delete_file', {
          file_id: 'trash-me',
        });

        expectErrorResult(result);
      });
    });

    // ---- revoke_access ----
    describe('[smoke] revoke_access', () => {
      it('revokes a permission (204 No Content) → revoked:true, already_absent:false', async () => {
        mockFetchSuccess({}, 204);

        const result = await executor.executeAction(USER_ID, 'revoke_access', {
          file_id: 'file-3',
          permission_id: 'perm-1',
        });

        expectSuccessResult(result);
        expect(result.data.revoked).toBe(true);
        expect(result.data.already_absent).toBe(false);
        expectFetchCalledWith('files/file-3/permissions/perm-1', 'DELETE');
      });
    });

    describe('[full] revoke_access', () => {
      it('idempotency: 404 (permission already gone) → revoked:true, already_absent:true (not thrown)', async () => {
        mockFetchError(404, { error: { code: 404, message: 'Permission not found' } });

        const result = await executor.executeAction(USER_ID, 'revoke_access', {
          file_id: 'file-3',
          permission_id: 'perm-gone',
        });

        expectSuccessResult(result);
        expect(result.data.revoked).toBe(true);
        expect(result.data.already_absent).toBe(true);
      });

      it('handles 401 auth_failed', async () => {
        mockFetchError(401, { error: { code: 401, message: 'Invalid credentials' } });

        const result = await executor.executeAction(USER_ID, 'revoke_access', {
          file_id: 'file-3',
          permission_id: 'perm-1',
        });

        expectErrorResult(result);
      });

      it('rejects missing permission_id (invalid input)', async () => {
        const result = await executor.executeAction(USER_ID, 'revoke_access', {
          file_id: 'file-3',
        });

        expectErrorResult(result);
      });
    });
  });
});

// ─── PROD-1b.3 (E-10): Drive share notifications, workplan 10.1 ────────────
describe('GoogleDrivePluginExecutor — PROD-1b.3 share guard', () => {
  let executor: GoogleDrivePluginExecutor;

  /*
   * The guard is on under Jest (no VERCEL_ENV). The list holds one domain;
   * `example.com` itself is not on it, so UNLISTED is refused.
   */
  const ALLOWLIST = '@team.example.com';
  const LISTED_A = 'tester.one@team.example.com';
  const LISTED_B = 'tester.two@team.example.com';
  const LISTED_GROUP = 'testers@team.example.com';
  const UNLISTED = 'outsider@example.com';
  const UNLISTED_GROUP = 'everyone@example.com';
  const FILE_ID = 'file-share-1';
  const PERMISSIONS_URL = `https://www.googleapis.com/drive/v3/files/${FILE_ID}/permissions`;
  /* Today's metadata read, copied from getFileMetadata so an equality check can pin it. */
  const METADATA_FIELDS =
    'id, name, mimeType, size, createdTime, modifiedTime, description, owners, lastModifyingUser, webViewLink, webContentLink, iconLink, thumbnailLink, parents, shared, starred, trashed, version, originalFilename, fileExtension, md5Checksum, headRevisionId, sharingUser, capabilities';
  const METADATA_URL = (() => {
    const url = new URL(`https://www.googleapis.com/drive/v3/files/${FILE_ID}`);
    url.searchParams.set('fields', METADATA_FIELDS);
    return url.toString();
  })();
  /* Text only Google's body holds, so a test can prove the body went nowhere. */
  const GOOGLE_BODY_MARKER = 'Bad Request. User message';
  const KEPT_SENTENCE = 'Recipients earlier in the list keep their access.';

  const definition = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'lib', 'plugins', 'definitions', 'google-drive-plugin-v2.json'), 'utf8')
  ) as { actions: { share_file: { output_guidance: { common_errors: Record<string, string> } } } };
  const COMMON_ERRORS = definition.actions.share_file.output_guidance.common_errors;

  const fileMetadata = { id: FILE_ID, name: 'Plan.doc', mimeType: 'text/plain', webViewLink: 'https://drive.google.com/file/d/file-share-1/view' };
  /* Modelled on Google's documented invalidSharingRequest example, which names the address. */
  const googleError = (status: number, reason: string, address: string) => ({
    error: {
      code: status,
      message: `${GOOGLE_BODY_MARKER}: "${address} could not be shared with."`,
      errors: [{ domain: 'global', reason, message: `${GOOGLE_BODY_MARKER}: "${address} could not be shared with."` }],
    },
  });

  const calls = () => getAllFetchCalls();
  const methodOf = (c: { options?: RequestInit }) => String(c.options?.method ?? 'GET').toUpperCase();
  const methods = () => calls().map(methodOf);
  const bodyText = (c: { options?: RequestInit }) => String(c.options?.body ?? '');
  const logsAt = (level: string) => mockLogged.filter((l) => l.level === level);

  /*
   * An Error's `message` and `stack` are not own enumerable properties, so plain
   * JSON drops them; the base executor logs the thrown error as `{ err }`.
   */
  const serialise = (value: unknown): string =>
    JSON.stringify(value, (_key, v: unknown) => (v instanceof Error ? { message: v.message, stack: v.stack } : v));

  /*
   * P-1: no info/warn/error line carries an address or Google's body text.
   * Debug is left out: the base executor's pre-existing normalisation line logs
   * a string parameter at debug (workplan O-5), and production logs at info.
   */
  const expectNothingPersonalLogged = () => {
    const text = serialise(mockLogged.filter((l) => l.level !== 'debug' && l.level !== 'trace').map((l) => l.args));
    for (const needle of ['example.com', GOOGLE_BODY_MARKER, 'could not be shared']) expect(text).not.toContain(needle);
  };

  const expectRefused = (result: Awaited<ReturnType<GoogleDrivePluginExecutor['executeAction']>>) => {
    expectSuccessResult(result);
    expect(calls()).toHaveLength(0);
    expect(result.data.allowlist_suppressed).toBe(true);
    expect(result.data.status).toBe('not_shared');
    expect(result.data.permission_ids).toEqual([]);
    expect(result.data.shared_with).toEqual([]);
    expect(result.data.sharedWith).toEqual([]);
    expect(result.data.file_id).toBe(FILE_ID);
  };

  const refusalLine = () => logsAt('warn').find((l) => l.args[1] === SHARE_REFUSED_MESSAGE);
  const failureLine = () => logsAt('error').find((l) => l.args[1] === 'Drive share failed for one recipient');

  const share = (params: Record<string, unknown>) =>
    executor.executeAction(USER_ID, 'share_file', { file_id: FILE_ID, role: 'reader', ...params });

  const asProduction = (list?: string) => {
    process.env.VERCEL_ENV = 'production';
    if (list === undefined) delete process.env.EMAIL_RECIPIENT_ALLOWLIST;
    else process.env.EMAIL_RECIPIENT_ALLOWLIST = list;
  };

  let envBefore: NodeJS.ProcessEnv;

  beforeAll(async () => {
    const ctx = await createTestExecutor(GoogleDrivePluginExecutor, PLUGIN_KEY);
    executor = ctx.executor;
  });

  beforeEach(() => {
    envBefore = { ...process.env };
    delete process.env.VERCEL_ENV;
    process.env.EMAIL_RECIPIENT_ALLOWLIST = ALLOWLIST;
    mockLogged.length = 0;
  });

  afterEach(() => {
    restoreFetch();
    process.env = envBefore;
  });

  describe('user and group shares', () => {
    it('S-1 two listed addresses: shared exactly as today (happy path)', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { body: { id: 'perm-b' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, PERMISSIONS_URL, METADATA_URL]);
      expect(methods()).toEqual(['POST', 'POST', 'GET']);
      expect(bodyText(calls()[0])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_A}"}`);
      expect(bodyText(calls()[1])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_B}"}`);
      expect(result.data.permission_ids).toEqual(['perm-a', 'perm-b']);
      expect(result.data.allowlist_suppressed).toBeUndefined();
      expect(refusalLine()).toBeUndefined();
    });

    it('S-2 one listed and one unlisted: nothing shared, counts-only warn (failure path)', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, UNLISTED] });

      expectRefused(result);
      expect(refusalLine()?.args[0]).toEqual({
        action: 'share_file',
        permissionType: 'user',
        reason: 'recipient_not_allowed',
        isProduction: false,
        recipientCount: 2,
        refusedCount: 1,
      });
      expectNothingPersonalLogged();
    });

    it('S-3 every address unlisted: refused', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: [UNLISTED, 'another@example.com'] }));
    });

    it('S-4 guard on and the list unset: refused as allowlist_unset', async () => {
      delete process.env.EMAIL_RECIPIENT_ALLOWLIST;
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: [LISTED_A] }));
      expect(refusalLine()?.args[0]).toEqual(expect.objectContaining({ reason: 'allowlist_unset' }));
    });

    it('S-5 an unlisted group address: refused', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'group', email_addresses: [UNLISTED_GROUP] }));
      expect(refusalLine()?.args[0]).toEqual(expect.objectContaining({ permissionType: 'group' }));
      expectNothingPersonalLogged();
    });

    it('S-6 a listed group address: one POST with type group, then the metadata read', async () => {
      mockFetchSequence([{ body: { id: 'perm-g' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'group', email_addresses: [LISTED_GROUP] });

      expectSuccessResult(result);
      expect(methods()).toEqual(['POST', 'GET']);
      expect(bodyText(calls()[0])).toBe(`{"type":"group","role":"reader","emailAddress":"${LISTED_GROUP}"}`);
      expect(result.data.allowlist_suppressed).toBeUndefined();
    });

    it('S-7 an element that is not a string: refused as unparseable (fail closed)', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: [LISTED_A, 42] }));
      expect(refusalLine()?.args[0]).toEqual(expect.objectContaining({ reason: 'unparseable_recipient' }));
    });

    it('S-8 one element joining a listed and an unlisted address: refused (the check splits it)', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: [`${LISTED_A}, ${UNLISTED}`] }));
      expectNothingPersonalLogged();
    });

    it('S-9 email_addresses given as one unlisted string: refused', async () => {
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: UNLISTED }));
    });

    it('S-10 an empty list: as today, only the metadata read, nothing flagged', async () => {
      mockFetchSuccess(fileMetadata);
      const result = await share({ permission_type: 'user', email_addresses: [] });

      expectSuccessResult(result);
      expect(methods()).toEqual(['GET']);
      expect(result.data.permission_ids).toEqual([]);
      expect(result.data.allowlist_suppressed).toBeUndefined();
      expect(refusalLine()).toBeUndefined();
    });
  });

  describe('production and the other share types', () => {
    it('S-11 production with the list absent: byte-identical requests, no warn', async () => {
      asProduction();
      mockFetchSequence([{ body: { id: 'perm-a' } }, { body: { id: 'perm-b' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, UNLISTED] });

      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, PERMISSIONS_URL, METADATA_URL]);
      expect(methods()).toEqual(['POST', 'POST', 'GET']);
      expect(bodyText(calls()[0])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_A}"}`);
      expect(bodyText(calls()[1])).toBe(`{"type":"user","role":"reader","emailAddress":"${UNLISTED}"}`);
      expect(result.data.allowlist_suppressed).toBeUndefined();
      expect(logsAt('warn')).toEqual([]);
    });

    it('S-12 production with the list set: the same switch refuses an unlisted address', async () => {
      asProduction(ALLOWLIST);
      mockFetchSuccess({ id: 'perm-x' });
      expectRefused(await share({ permission_type: 'user', email_addresses: [UNLISTED] }));
      expect(refusalLine()?.args[0]).toEqual(expect.objectContaining({ isProduction: true }));
    });

    /*
     * S-13 pinned `anyone` with an address in email_addresses as a link share.
     * D-O1 refuses that request before any call; D-O1 T-6 replaces it.
     */

    it('S-14 domain: one POST carrying no address', async () => {
      mockFetchSequence([{ body: { id: 'perm-dom' } }, { body: fileMetadata }]);
      await share({ permission_type: 'domain' });
      expect(methods()).toEqual(['POST', 'GET']);
      expect(bodyText(calls()[0])).toBe('{"type":"domain","role":"reader"}');
    });

    it('S-15 user with no email_addresses: the single-permission call carries no address', async () => {
      mockFetchSequence([{ body: { id: 'perm-u' } }, { body: fileMetadata }]);
      await share({ permission_type: 'user' });
      expect(methods()).toEqual(['POST', 'GET']);
      expect(bodyText(calls()[0])).toBe('{"type":"user","role":"reader"}');
    });

    it('S-16 specific_users with an unlisted address: refused with zero calls, no request carries the address', async () => {
      mockFetchSequence([{ body: { id: 'perm-legacy' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'specific_users', email_addresses: [UNLISTED] });
      // D-O1: the legacy name now reaches the person-share branch, so the check refuses it.
      expectRefused(result);
      for (const call of calls()) {
        expect(bodyText(call)).not.toContain('emailAddress');
        expect(bodyText(call)).not.toContain(UNLISTED);
        expect(call.url).not.toContain(UNLISTED);
        expect(call.url).not.toContain(encodeURIComponent(UNLISTED));
      }
    });
  });

  describe('a Google failure partway through the list', () => {
    it('E-1 a 400 naming the address: address-free result and log, earlier recipients noted', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 400, body: googleError(400, 'invalidSharingRequest', LISTED_B) }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expectErrorResult(result);
      const shown = `${result.error ?? ''} ${result.message ?? ''}`;
      for (const needle of [LISTED_A, LISTED_B, 'example.com', GOOGLE_BODY_MARKER, 'could not be shared']) {
        expect(shown).not.toContain(needle);
      }
      expect(result.message).toContain(KEPT_SENTENCE);
      expect(failureLine()?.args[0]).toEqual({
        action: 'share_file',
        permissionType: 'user',
        status: 400,
        reason: 'invalidSharingRequest',
        position: 2,
        recipientCount: 2,
        createdCount: 1,
      });
      expectNothingPersonalLogged();
    });

    it('E-2 the same on production with the list absent: the privacy fix applies everywhere', async () => {
      asProduction();
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 400, body: googleError(400, 'invalidSharingRequest', UNLISTED) }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, UNLISTED] });

      expectErrorResult(result);
      const shown = `${result.error ?? ''} ${result.message ?? ''}`;
      for (const needle of ['example.com', GOOGLE_BODY_MARKER]) expect(shown).not.toContain(needle);
      expect(failureLine()?.args[0]).toEqual(expect.objectContaining({ status: 400, position: 2, createdCount: 1 }));
      expectNothingPersonalLogged();
    });

    it('E-3 a 401: no refresh-and-retry rerun of the loop, auth_failed text as today', async () => {
      /*
       * SA condition 1: its own executor. The shared harness's refreshToken hands
       * back the refused token, so the base executor would report rather than
       * retry, and this test could not fail. Here a refresh yields a NEW token,
       * so a retry, if the message were framed for it, would really run.
       */
      const pluginManager = await createTestPluginManager();
      const userConnections = createMockUserConnections(PLUGIN_KEY);
      userConnections.refreshToken = jest
        .fn()
        .mockResolvedValue(createMockConnection(PLUGIN_KEY, { access_token: 'mock-access-token-refreshed' }));
      userConnections.recordDeadGrant = jest.fn().mockResolvedValue(undefined);
      const retryable = new GoogleDrivePluginExecutor(userConnections, pluginManager);

      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 401, body: googleError(401, 'authError', LISTED_B) }]);
      const result = await retryable.executeAction(USER_ID, 'share_file', {
        file_id: FILE_ID,
        permission_type: 'user',
        email_addresses: [LISTED_A, LISTED_B],
      });

      expectErrorResult(result);
      expect(calls()).toHaveLength(2);
      expect(userConnections.refreshToken).not.toHaveBeenCalled();
      expect(result.message).toBe(COMMON_ERRORS.auth_failed);
    });

    it('E-4 a body that is not JSON: reason unknown, no body text anywhere', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 400, body: `<html>${GOOGLE_BODY_MARKER} ${LISTED_B}</html>` }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expectErrorResult(result);
      expect(failureLine()?.args[0]).toEqual(expect.objectContaining({ reason: 'unknown' }));
      expect(result.message).not.toContain(GOOGLE_BODY_MARKER);
      expectNothingPersonalLogged();
    });

    it('E-5 a reason that is not a plain word: unknown', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 400, body: googleError(400, LISTED_B, LISTED_B) }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expect(failureLine()?.args[0]).toEqual(expect.objectContaining({ reason: 'unknown' }));
      expect(result.message).not.toContain(LISTED_B);
    });

    it('E-5b a long real-shape reason code is kept', async () => {
      const longReason = 'cannotShareTeamDriveTopFolderWithAnyoneOrDomains';
      expect(longReason.length).toBeGreaterThan(40);
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 403, body: googleError(403, longReason, LISTED_B) }]);
      await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expect(failureLine()?.args[0]).toEqual(expect.objectContaining({ reason: longReason }));
    });

    it('E-6 a 403: permission_denied text as today (the mapper still sees the status)', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { status: 403, body: googleError(403, 'insufficientFilePermissions', LISTED_B) }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expectErrorResult(result);
      expect(result.message).toBe(COMMON_ERRORS.permission_denied);
    });

    it('E-7 a failure at the first address: nothing created, no "keep their access" sentence', async () => {
      mockFetchSequence([{ status: 400, body: googleError(400, 'invalidSharingRequest', LISTED_A) }]);
      const result = await share({ permission_type: 'user', email_addresses: [LISTED_A, LISTED_B] });

      expectErrorResult(result);
      expect(calls()).toHaveLength(1);
      expect(failureLine()?.args[0]).toEqual(expect.objectContaining({ position: 1, createdCount: 0 }));
      expect(result.message).not.toContain('keep their access');
      expectNothingPersonalLogged();
    });
  });

  // ─── D-O1: a share that names people never becomes a public link (workplan 10.1) ───
  describe('D-O1 share type', () => {
    /*
     * The two thrown sentences, word for word. The result message must contain
     * them whole, which proves no error mapper reclassified them (SA B-3).
     */
    const UNKNOWN_TYPE_SENTENCE =
      'share_file needs permission_type anyone, user, group or domain; the value given is not one of them.';
    const LINK_WITH_ADDRESSES_SENTENCE =
      'share_file was given email_addresses with a link-type permission. Use permission_type user or group to share with named people, or remove email_addresses for a link share.';

    type ShareResult = Awaited<ReturnType<GoogleDrivePluginExecutor['executeAction']>>;

    /* A request that should never reach Google still gets replies, so a regression shows as calls. */
    const mockAnyShare = () => mockFetchSequence([{ body: { id: 'perm-x' } }, { body: fileMetadata }]);

    const expectNoAnyoneBody = () => {
      for (const call of calls()) expect(bodyText(call)).not.toContain('"anyone"');
    };

    const expectThrownBeforeAnyRequest = (result: ShareResult, sentence: string) => {
      expectErrorResult(result);
      expect(calls()).toHaveLength(0);
      expect(result.message).toContain(sentence);
    };

    const expectLinkShare = (result: ShareResult) => {
      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, METADATA_URL]);
      expect(methods()).toEqual(['POST', 'GET']);
      expect(bodyText(calls()[0])).toBe('{"type":"anyone","role":"reader"}');
      expect(result.data.permission_id).toBe('perm-link');
      expect(result.data.permission_type).toBe('anyone');
    };

    it('T-1 specific_users with two listed addresses: one user share each (happy path)', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { body: { id: 'perm-b' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'specific_users', email_addresses: [LISTED_A, LISTED_B] });

      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, PERMISSIONS_URL, METADATA_URL]);
      expect(methods()).toEqual(['POST', 'POST', 'GET']);
      expect(bodyText(calls()[0])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_A}"}`);
      expect(bodyText(calls()[1])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_B}"}`);
      expectNoAnyoneBody();
      expect(result.data.permission_ids).toEqual(['perm-a', 'perm-b']);
      expect(refusalLine()).toBeUndefined();
      expectNothingPersonalLogged();
    });

    it('T-2 specific_users with one unlisted address: refused whole, zero calls (the refused-address case)', async () => {
      mockAnyShare();
      const result = await share({ permission_type: 'specific_users', email_addresses: [LISTED_A, UNLISTED] });

      expectRefused(result);
      expect(refusalLine()?.args[0]).toEqual({
        action: 'share_file',
        permissionType: 'user',
        reason: 'recipient_not_allowed',
        isProduction: false,
        recipientCount: 2,
        refusedCount: 1,
      });
      expect(logsAt('warn').filter((l) => l.args[1] === SHARE_REFUSED_MESSAGE)).toHaveLength(1);
      expectNothingPersonalLogged();
    });

    it('T-3 no type with one listed address: shared as user', async () => {
      mockFetchSequence([{ body: { id: 'perm-a' } }, { body: fileMetadata }]);
      const result = await share({ email_addresses: [LISTED_A] });

      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, METADATA_URL]);
      expect(bodyText(calls()[0])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_A}"}`);
      expectNoAnyoneBody();
      expectNothingPersonalLogged();
    });

    it('T-4 no type with one unlisted address: refused as user, zero calls', async () => {
      mockAnyShare();
      expectRefused(await share({ email_addresses: [UNLISTED] }));
      expect(refusalLine()?.args[0]).toEqual(expect.objectContaining({ permissionType: 'user', refusedCount: 1 }));
      expectNothingPersonalLogged();
    });

    it('T-5 no type with an empty list: only the metadata read, no permission', async () => {
      mockFetchSuccess(fileMetadata);
      const result = await share({ email_addresses: [] });

      expectSuccessResult(result);
      expect(methods()).toEqual(['GET']);
      expect(result.data.permission_ids).toEqual([]);
      expectNoAnyoneBody();
      expect(refusalLine()).toBeUndefined();
    });

    it('T-6 anyone with an address: thrown before any request, the sentence shown whole (replaces S-13)', async () => {
      mockAnyShare();
      const result = await share({ permission_type: 'anyone', email_addresses: [LISTED_A] });

      expectThrownBeforeAnyRequest(result, LINK_WITH_ADDRESSES_SENTENCE);
      for (const needle of [LISTED_A, 'example.com']) expect(`${result.error ?? ''} ${result.message ?? ''}`).not.toContain(needle);
      expectNothingPersonalLogged();
    });

    it('T-7 domain with an address: thrown before any request', async () => {
      mockAnyShare();
      expectThrownBeforeAnyRequest(
        await share({ permission_type: 'domain', email_addresses: [LISTED_A] }),
        LINK_WITH_ADDRESSES_SENTENCE
      );
      expectNothingPersonalLogged();
    });

    it('T-8 anyone with an empty list: thrown before any request (an empty list still counts)', async () => {
      mockAnyShare();
      expectThrownBeforeAnyRequest(await share({ permission_type: 'anyone', email_addresses: [] }), LINK_WITH_ADDRESSES_SENTENCE);
    });

    it('T-9 an unknown type (private): thrown before any request, not a public link', async () => {
      mockAnyShare();
      const result = await share({ permission_type: 'private' });

      expectThrownBeforeAnyRequest(result, UNKNOWN_TYPE_SENTENCE);
      expect(result.message).not.toContain('private');
    });

    it('T-10 anyone with no addresses: the plain link share still works', async () => {
      mockFetchSequence([{ body: { id: 'perm-link' } }, { body: fileMetadata }]);
      expectLinkShare(await share({ permission_type: 'anyone' }));
    });

    it('T-11 no type and no addresses: a link share, as documented', async () => {
      mockFetchSequence([{ body: { id: 'perm-link' } }, { body: fileMetadata }]);
      expectLinkShare(await share({}));
    });

    it('T-12 the legacy anyone_with_link with no addresses: a link share', async () => {
      mockFetchSequence([{ body: { id: 'perm-link' } }, { body: fileMetadata }]);
      expectLinkShare(await share({ permission_type: 'anyone_with_link' }));
    });

    it('T-13 production with the list unset, specific_users: the named people, not a link', async () => {
      asProduction();
      mockFetchSequence([{ body: { id: 'perm-a' } }, { body: { id: 'perm-b' } }, { body: fileMetadata }]);
      const result = await share({ permission_type: 'specific_users', email_addresses: [LISTED_A, UNLISTED] });

      expectSuccessResult(result);
      expect(calls().map((c) => c.url)).toEqual([PERMISSIONS_URL, PERMISSIONS_URL, METADATA_URL]);
      expect(methods()).toEqual(['POST', 'POST', 'GET']);
      expect(bodyText(calls()[0])).toBe(`{"type":"user","role":"reader","emailAddress":"${LISTED_A}"}`);
      expect(bodyText(calls()[1])).toBe(`{"type":"user","role":"reader","emailAddress":"${UNLISTED}"}`);
      expectNoAnyoneBody();
      expect(result.data.allowlist_suppressed).toBeUndefined();
      // The generic guard still warns that the legacy name is outside the enum (R-6); the check does not.
      expect(refusalLine()).toBeUndefined();
    });

    it('T-14 an inherited name (constructor) as the type: thrown before any request', async () => {
      mockAnyShare();
      expectThrownBeforeAnyRequest(await share({ permission_type: 'constructor' }), UNKNOWN_TYPE_SENTENCE);
    });

    it('T-15 the definition: no default to swap in, a fixed enum, descriptions the model reads whole', () => {
      type Prop = { default?: unknown; enum?: string[]; description?: string };
      const shareFile = (
        JSON.parse(
          fs.readFileSync(path.join(process.cwd(), 'lib', 'plugins', 'definitions', 'google-drive-plugin-v2.json'), 'utf8')
        ) as {
          actions: {
            share_file: {
              parameters: { properties: { permission_type: Prop; email_addresses: Prop } };
              output_guidance: { sample_output: { permission_type: string } };
            };
          };
        }
      ).actions.share_file;
      const { permission_type: typeProp, email_addresses: addressesProp } = shareFile.parameters.properties;

      expect('default' in typeProp).toBe(false);
      expect(typeProp.enum).toEqual(['anyone', 'user', 'group', 'domain']);
      expect(typeProp.enum).toContain(shareFile.output_guidance.sample_output.permission_type);
      for (const prop of [typeProp, addressesProp]) {
        expect(typeof prop.description).toBe('string');
        expect(prop.description).not.toContain('specific_users');
        // PluginVocabularyExtractor cuts anything longer before the model reads it (SA B-1).
        expect((prop.description ?? '').length).toBeLessThanOrEqual(120);
      }
    });

    it('T-16 an address in the type field: thrown before any request, the address not echoed', async () => {
      /*
       * expectNothingPersonalLogged is deliberately not asserted: the generic
       * param guard's passthrough warn logs the offending value, as its default
       * branch already did. That is finding F-1, outside this slice.
       */
      mockAnyShare();
      const result = await share({ permission_type: UNLISTED });

      expectThrownBeforeAnyRequest(result, UNKNOWN_TYPE_SENTENCE);
      for (const needle of [UNLISTED, 'example.com']) expect(`${result.error ?? ''} ${result.message ?? ''}`).not.toContain(needle);
    });
  });
});
