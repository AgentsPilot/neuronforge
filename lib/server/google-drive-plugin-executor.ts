// lib/server/google-drive-plugin-executor.ts

import { UserPluginConnections } from './user-plugin-connections';
import { PluginManagerV2 } from './plugin-manager-v2';
import { ExecutionResult } from '@/lib/types/plugin-types';
import { GoogleBasePluginExecutor } from './google-base-plugin-executor';
import {
  checkOutboundRecipients,
  recipientsOf,
  refusalLogFields,
  SHARE_REFUSED_MESSAGE,
} from '@/lib/email/recipientAllowList';

const pluginName = 'google-drive'; // Current plugin key

/** Google's reason codes are camelCase words; the longest real ones run past 40 characters. */
const SHARE_REASON_SHAPE = /^[A-Za-z0-9]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Google's reason code for a failed share, or `unknown` (PROD-1b.3).
 *
 * Only the code survives, and only when it is a plain word: Google's error body
 * can name the person being shared with (its documented `invalidSharingRequest`
 * message does) or the file, so the body itself is never logged or thrown. A
 * value of letters and digits cannot hold an address.
 */
function shareFailureReason(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return 'unknown';
  }
  const error = isRecord(parsed) ? parsed.error : undefined;
  const errors = isRecord(error) ? error.errors : undefined;
  const first = Array.isArray(errors) ? errors[0] : undefined;
  const reason = isRecord(first) ? first.reason : undefined;
  return typeof reason === 'string' && SHARE_REASON_SHAPE.test(reason) ? reason : 'unknown';
}

/** The permission types Google Drive accepts for share_file (D-O1). */
const SHARE_TYPES = ['anyone', 'user', 'group', 'domain'] as const;
type ShareType = (typeof SHARE_TYPES)[number];

const isShareType = (value: unknown): value is ShareType =>
  typeof value === 'string' && (SHARE_TYPES as readonly string[]).includes(value);

/** Names older workflows still send, mapped to the Drive type they meant. */
const LEGACY_SHARE_TYPES: Readonly<Record<string, ShareType>> = {
  anyone_with_link: 'anyone',
  anyone_can_view: 'anyone',
  anyone_can_edit: 'anyone',
  specific_users: 'user'
};

/*
 * D-O1: both sentences are mapped by no error mapper on this path, so the base
 * default shows them word for word. They hold no digit (a status number would
 * be read as a status, and `failed: NNN` would trigger the refresh-and-retry),
 * and none of the words the Google or Drive mappers look for, in any letter
 * case. Neither echoes the value sent, which a model may have filled with an
 * address.
 */
const SHARE_TYPE_UNKNOWN_MESSAGE =
  'share_file needs permission_type anyone, user, group or domain; the value given is not one of them.';
const SHARE_LINK_WITH_ADDRESSES_MESSAGE =
  'share_file was given email_addresses with a link-type permission. Use permission_type user or group to share with named people, or remove email_addresses for a link share.';

/**
 * The one place share_file's permission type is decided (D-O1). Fails closed:
 * a request that names people never becomes a link share.
 *
 * The definition declares no default for `permission_type` on purpose. With a
 * default, the generic param guard swaps any value outside the enum for it
 * before this code runs, so `specific_users` (and `private`) became `anyone`, a
 * public link, and the addresses were dropped. Without one, the guard passes
 * the value through and this function interprets it.
 */
function resolveShareType(permissionType: unknown, emailAddresses: unknown): ShareType {
  // An empty list still counts: it is usually an earlier step's list that came back empty (D-4).
  const carriesAddresses = Array.isArray(emailAddresses);

  // Only `undefined` and '' are "not given"; anything else must name a type (SA N-1).
  if (permissionType === undefined || permissionType === '') {
    return carriesAddresses ? 'user' : 'anyone';
  }

  // Own-key lookup, so an inherited name such as `constructor` maps to nothing.
  const mapped: unknown =
    typeof permissionType === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_SHARE_TYPES, permissionType)
      ? LEGACY_SHARE_TYPES[permissionType]
      : permissionType;

  if (!isShareType(mapped)) {
    throw new Error(SHARE_TYPE_UNKNOWN_MESSAGE);
  }
  if ((mapped === 'anyone' || mapped === 'domain') && carriesAddresses) {
    throw new Error(SHARE_LINK_WITH_ADDRESSES_MESSAGE);
  }
  return mapped;
}

export class GoogleDrivePluginExecutor extends GoogleBasePluginExecutor {
  constructor(userConnections: UserPluginConnections, pluginManager: PluginManagerV2) {
    super(pluginName, userConnections, pluginManager);
  }
  
  // Execute Gmail action with validation and error handling
  protected async executeSpecificAction(
    connection: any,
    actionName: string,
    parameters: any
  ): Promise<any> {
    // Users naturally paste full Drive URLs (folder/file links) where an action
    // expects a bare ID. Normalise those URL-shaped id params to their ID before
    // dispatch so every action accepts either form. Bare IDs/'root' pass through.
    this.normalizeDriveIdParams(parameters);

    // Execute the specific action
      let result: any;
      switch (actionName) {
        case 'list_files':
          result = await this.listFiles(connection, parameters);
          break;
        case 'search_files':
          result = await this.searchFiles(connection, parameters);
          break;
        case 'get_file_metadata':
          result = await this.getFileMetadata(connection, parameters);
          break;
        case 'read_file_content':
          result = await this.readFileContent(connection, parameters);
          break;
        case 'download_file':
          result = await this.downloadFile(connection, parameters);
          break;
        case 'get_folder_contents':
          result = await this.getFolderContents(connection, parameters);
          break;
        case 'create_folder':
          result = await this.createFolder(connection, parameters);
          break;
        case 'get_or_create_folder':
          result = await this.getOrCreateFolder(connection, parameters);
          break;
        case 'upload_file':
          result = await this.uploadFile(connection, parameters);
          break;
        case 'share_file':
          result = await this.shareFile(connection, parameters);
          break;
        case 'move_file':
          result = await this.moveFile(connection, parameters);
          break;
        case 'rename_file':
          result = await this.renameFile(connection, parameters);
          break;
        case 'copy_file':
          result = await this.copyFile(connection, parameters);
          break;
        case 'delete_file':
          result = await this.deleteFile(connection, parameters);
          break;
        case 'revoke_access':
          result = await this.revokeAccess(connection, parameters);
          break;
        default:
          return {
            success: false,
            error: 'Unknown action',
            message: `Action ${actionName} not supported`
          };
      }

      return result;
  }

  /**
   * Extract a bare Drive ID from a value that may be a full Drive/Docs URL.
   * Handles folder links (`/folders/{id}`), file/doc links (`/d/{id}`), and
   * `?id={id}` query forms. Non-URL values (a bare id, or `root`) are returned
   * unchanged, so this is safe to apply unconditionally.
   */
  private extractDriveId(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    const v = value.trim();
    if (!/^https?:\/\//i.test(v)) return v; // already a bare id (or 'root')
    const pathMatch = v.match(/\/(?:folders|d)\/([a-zA-Z0-9_-]+)/);
    if (pathMatch) return pathMatch[1];
    const queryMatch = v.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (queryMatch) return queryMatch[1];
    return v; // unrecognised URL shape — let the API surface a meaningful error
  }

  /** Normalise URL-shaped id params (folder_id / file_id / parent_folder_id) to bare IDs, in place. */
  private normalizeDriveIdParams(parameters: any): void {
    if (!parameters || typeof parameters !== 'object') return;
    for (const key of ['folder_id', 'file_id', 'parent_folder_id', 'target_folder_id']) {
      if (parameters[key] != null) parameters[key] = this.extractDriveId(parameters[key]);
    }
  }

  // List files with optional filtering
  private async listFiles(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Listing files via Google Drive API');

    // Build query
    let query = this.buildListQuery(parameters);
    
    // Build request URL
    const url = new URL(`${this.googleApisUrl}/drive/v3/files`);
    url.searchParams.set('pageSize', (parameters.max_results || 20).toString());
    url.searchParams.set('fields', 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, owners, webViewLink, iconLink, thumbnailLink, parents, shared, starred, trashed)');
    
    if (query) {
      url.searchParams.set('q', query);
    }
    
    if (parameters.order_by) {
      const orderByMap: Record<string, string> = {
        'modifiedTime': 'modifiedTime desc',
        'name': 'name',
        'createdTime': 'createdTime desc',
        'folder': 'folder,name',
        'starred': 'starred desc,name'
      };
      url.searchParams.set('orderBy', orderByMap[parameters.order_by] || 'modifiedTime desc');
    }

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Drive list failed');
      throw new Error(`Drive API error: ${response.status} - ${errorData}`);
    }

    const data = await response.json();
    
    return {
      files: data.files || [],
      // Primary format (snake_case to match schema)
      file_count: (data.files || []).length,
      next_page_token: data.nextPageToken,
      has_more: !!data.nextPageToken,
      query_used: query,
      retrieved_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileCount: (data.files || []).length,
      nextPageToken: data.nextPageToken,
      hasMore: !!data.nextPageToken,
      queryUsed: query,
      retrievedAt: new Date().toISOString()
    };
  }

  // Search files using Drive's query syntax
  private async searchFiles(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Searching files via Google Drive API');

    // Build search query
    let query = parameters.query || '';
    
    // Add search scope
    if (parameters.search_scope) {
      const scopeQueries: Record<string, string> = {
        'owned_by_me': "'me' in owners",
        'shared_with_me': "sharedWithMe = true",
        'starred': "starred = true"
      };
      
      if (scopeQueries[parameters.search_scope]) {
        query = query ? `(${query}) and ${scopeQueries[parameters.search_scope]}` : scopeQueries[parameters.search_scope];
      }
    }
    
    // Add file type filters
    if (parameters.file_types && parameters.file_types.length > 0) {
      const mimeTypes = this.fileTypesToMimeTypes(parameters.file_types);
      if (mimeTypes.length > 0) {
        const mimeQuery = mimeTypes.map(mt => `mimeType = '${mt}'`).join(' or ');
        query = query ? `(${query}) and (${mimeQuery})` : `(${mimeQuery})`;
      }
    }
    
    // Exclude trashed files by default
    query = query ? `(${query}) and trashed = false` : 'trashed = false';

    const url = new URL(`${this.googleApisUrl}/drive/v3/files`);
    url.searchParams.set('q', query);
    url.searchParams.set('pageSize', (parameters.max_results || 20).toString());
    url.searchParams.set('fields', 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, owners, webViewLink, iconLink, thumbnailLink, parents, shared, starred)');
    url.searchParams.set('orderBy', 'modifiedTime desc');

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Drive search failed');
      throw new Error(`Drive search failed: ${response.status} - ${errorData}`);
    }

    const data = await response.json();
    
    if (!data.files || data.files.length === 0) {
      return {
        files: [],
        file_count: 0,
        search_query: query,
        message: 'No files found matching search criteria'
      };
    }

    return {
      files: data.files,
      // Primary format (snake_case to match schema)
      file_count: data.files.length,
      search_query: query,
      next_page_token: data.nextPageToken,
      has_more: !!data.nextPageToken,
      searched_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileCount: data.files.length,
      searchQuery: query,
      nextPageToken: data.nextPageToken,
      hasMore: !!data.nextPageToken,
      searchedAt: new Date().toISOString()
    };
  }

  // Get detailed metadata for a specific file
  private async getFileMetadata(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Getting file metadata via Google Drive API');

    const fileId = parameters.file_id;
    let fields = 'id, name, mimeType, size, createdTime, modifiedTime, description, owners, lastModifyingUser, webViewLink, webContentLink, iconLink, thumbnailLink, parents, shared, starred, trashed, version, originalFilename, fileExtension, md5Checksum, headRevisionId, sharingUser, capabilities';
    
    if (parameters.include_permissions) {
      fields += ', permissions(id, type, emailAddress, role, displayName, photoLink, deleted)';
    }
    
    if (parameters.include_export_links) {
      fields += ', exportLinks';
    }

    const url = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    url.searchParams.set('fields', fields);

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Get file metadata failed');
      throw new Error(`Failed to get file metadata: ${response.status} - ${errorData}`);
    }

    const fileData = await response.json();
    
    return {
      file: fileData,
      // Primary format (snake_case to match schema)
      file_id: fileData.id,
      file_name: fileData.name,
      file_type: this.mimeTypeToFileType(fileData.mimeType),
      mime_type: fileData.mimeType,
      size_bytes: fileData.size ? parseInt(fileData.size) : 0,
      created_at: fileData.createdTime,
      modified_at: fileData.modifiedTime,
      owner: fileData.owners?.[0]?.displayName || fileData.owners?.[0]?.emailAddress,
      web_view_link: fileData.webViewLink,
      is_folder: fileData.mimeType === 'application/vnd.google-apps.folder',
      retrieved_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: fileData.id,
      fileName: fileData.name,
      fileType: this.mimeTypeToFileType(fileData.mimeType),
      mimeType: fileData.mimeType,
      sizeBytes: fileData.size ? parseInt(fileData.size) : 0,
      createdAt: fileData.createdTime,
      modifiedAt: fileData.modifiedTime,
      webViewLink: fileData.webViewLink,
      isFolder: fileData.mimeType === 'application/vnd.google-apps.folder',
      retrievedAt: new Date().toISOString()
    };
  }

  // Read file content
  private async readFileContent(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Reading file content via Google Drive API');

    const fileId = parameters.file_id;
    
    // First, get file metadata to determine type
    const metadataUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    metadataUrl.searchParams.set('fields', 'id, name, mimeType, size');

    const metadataResponse = await fetch(metadataUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!metadataResponse.ok) {
      throw new Error(`File not found: ${metadataResponse.status}`);
    }

    const metadata = await metadataResponse.json();
    const isGoogleDoc = metadata.mimeType.startsWith('application/vnd.google-apps.');
    
    // Check file size limit
    const maxSizeMb = parameters.max_size_mb || 5;
    const maxSizeBytes = maxSizeMb * 1024 * 1024;
    
    if (metadata.size && parseInt(metadata.size) > maxSizeBytes) {
      throw new Error(`File too large: ${this.formatFileSize(metadata.size)}. Maximum allowed: ${maxSizeMb}MB`);
    }

    let content: string;
    let exportFormat = parameters.export_format || 'text/plain';
    // The format we actually produced — reported back as export_format.
    let reportedFormat: string;

    if (isGoogleDoc) {
      // Export Google Workspace files
      const exportUrl = `${this.googleApisUrl}/drive/v3/files/${fileId}/export`;
      const exportParams = new URLSearchParams({ mimeType: exportFormat });

      const exportResponse = await fetch(`${exportUrl}?${exportParams}`, {
        headers: {
          'Authorization': `Bearer ${connection.access_token}`,
        },
      });

      if (!exportResponse.ok) {
        throw new Error(`Failed to export file: ${exportResponse.status}`);
      }

      content = await exportResponse.text();
      reportedFormat = exportFormat;
    } else {
      // Download non-Google-Workspace files.
      const downloadUrl = `${this.googleApisUrl}/drive/v3/files/${fileId}?alt=media`;

      const downloadResponse = await fetch(downloadUrl, {
        headers: {
          'Authorization': `Bearer ${connection.access_token}`,
        },
      });

      if (!downloadResponse.ok) {
        throw new Error(`Failed to download file: ${downloadResponse.status}`);
      }

      if (metadata.mimeType === 'application/pdf') {
        // Extract the PDF's real TEXT. Never `.text()` the raw bytes — that decodes binary
        // as UTF-8 and corrupts the content (WP-57 root cause). pdf-parse reads the text
        // layer of text-based PDFs. NOTE: scanned / image-only PDFs have no text layer and
        // yield little or no text — route those to document-extractor (OCR) instead.
        const buffer = Buffer.from(await downloadResponse.arrayBuffer());
        try {
          // eval('require') mirrors PdfTypeDetector — keeps the bundler from statically
          // pulling pdf-parse (whose index runs a test fixture when bundled).
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const pdfParse = eval('require')('pdf-parse');
          const parsed = await pdfParse(buffer);
          content = parsed?.text || '';
        } catch (err) {
          this.logger.warn({ err, fileId }, 'read_file_content: PDF text extraction failed — returning empty content');
          content = '';
        }
        reportedFormat = 'text/plain';
      } else {
        // Genuine text files (text/*, csv, html, json, …) decode cleanly. Other binaries
        // (docx/xlsx/images) are unchanged here — route those to document-extractor.
        content = await downloadResponse.text();
        reportedFormat = 'original';
      }
    }

    return {
      // Primary format (snake_case to match schema)
      file_id: fileId,
      file_name: metadata.name,
      file_size: this.formatFileSize(metadata.size),
      mime_type: metadata.mimeType,
      content: content,
      content_length: content.length,
      export_format: reportedFormat,
      read_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: fileId,
      fileName: metadata.name,
      fileSize: this.formatFileSize(metadata.size),
      mimeType: metadata.mimeType,
      contentLength: content.length,
      exportFormat: reportedFormat,
      readAt: new Date().toISOString()
    };
  }

  // Download a file's RAW BYTES as base64 (for binary files: PDF, image, DOCX, etc.).
  // Unlike readFileContent (which `.text()`s the download and is for extracting text
  // from Google Docs), this preserves the original bytes so file-based extractors like
  // document-extractor can OCR/parse them. See WP-57.
  private async downloadFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Downloading file bytes via Google Drive API');

    const fileId = parameters.file_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }

    // Fetch metadata first (name, mimeType, size)
    const metadataUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    metadataUrl.searchParams.set('fields', 'id, name, mimeType, size');

    const metadataResponse = await fetch(metadataUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!metadataResponse.ok) {
      throw new Error(`File not found: ${metadataResponse.status}`);
    }

    const metadata = await metadataResponse.json();

    // Native Google Workspace files have no downloadable bytes — they must be exported.
    // Direct the caller to read_file_content (which exports Docs/Sheets/Slides to text).
    if (metadata.mimeType?.startsWith('application/vnd.google-apps.')) {
      throw new Error(
        `'${metadata.name}' is a native Google file (${metadata.mimeType}) and has no downloadable bytes. ` +
        `Use read_file_content (export) for Google Docs/Sheets/Slides.`
      );
    }

    // Size guard
    const maxSizeMb = parameters.max_size_mb || 25;
    const maxSizeBytes = maxSizeMb * 1024 * 1024;
    if (metadata.size && parseInt(metadata.size) > maxSizeBytes) {
      throw new Error(`File too large: ${this.formatFileSize(metadata.size)}. Maximum allowed: ${maxSizeMb}MB`);
    }

    // Download raw bytes via alt=media and base64-encode them.
    // CRITICAL: use arrayBuffer() + Buffer base64 — NOT .text(), which mangles binary
    // content (the root cause of WP-57).
    const downloadUrl = `${this.googleApisUrl}/drive/v3/files/${fileId}?alt=media`;
    const downloadResponse = await fetch(downloadUrl, {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
      },
    });

    if (!downloadResponse.ok) {
      throw new Error(`Failed to download file: ${downloadResponse.status}`);
    }

    const arrayBuffer = await downloadResponse.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString('base64');

    return {
      file_id: fileId,
      filename: metadata.name,
      mimeType: metadata.mimeType,
      // Base64 bytes live in `content` to match document-extractor's file_content
      // x-input-mapping (from_file_object: "content") and its executor's `.content` check.
      content: base64,
      file_size: this.formatFileSize(metadata.size),
      downloaded_at: new Date().toISOString(),
    };
  }

  // Get folder contents
  private async getFolderContents(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Getting folder contents via Google Drive API');

    const folderId = parameters.folder_id === 'root' ? 'root' : parameters.folder_id;
    
    // Build query for folder contents
    let query = `'${folderId}' in parents and trashed = false`;
    
    const url = new URL(`${this.googleApisUrl}/drive/v3/files`);
    url.searchParams.set('q', query);
    url.searchParams.set('pageSize', (parameters.max_results || 50).toString());
    url.searchParams.set('fields', 'nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime, iconLink, webViewLink, parents, shared, starred)');
    
    if (parameters.order_by) {
      const orderByMap: Record<string, string> = {
        'name': 'name',
        'modifiedTime': 'modifiedTime desc',
        'createdTime': 'createdTime desc',
        'folder': 'folder,name'
      };
      url.searchParams.set('orderBy', orderByMap[parameters.order_by] || 'name');
    }

    const response = await fetch(url.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Get folder contents failed');
      throw new Error(`Failed to get folder contents: ${response.status} - ${errorData}`);
    }

    const data = await response.json();
    
    // Get folder name
    let folderName = folderId === 'root' ? 'My Drive' : 'Unknown Folder';
    if (folderId !== 'root') {
      try {
        const folderMetadata = await this.getFileMetadata(connection, { file_id: folderId });
        folderName = folderMetadata.file_name;
      } catch (error) {
        this.logger.warn({ err: error }, 'DEBUG: Could not get folder name:', error);
      }
    }
    
    // Separate folders and files
    const folders = (data.files || []).filter((f: any) => f.mimeType === 'application/vnd.google-apps.folder');
    const files = (data.files || []).filter((f: any) => f.mimeType !== 'application/vnd.google-apps.folder');

    return {
      // Primary format (snake_case to match schema)
      folder_id: folderId,
      folder_name: folderName,
      items: data.files || [],
      item_count: (data.files || []).length,
      folder_count: folders.length,
      file_count: files.length,
      folders: folders,
      files: files,
      next_page_token: data.nextPageToken,
      has_more: !!data.nextPageToken,
      retrieved_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      folderId: folderId,
      folderName: folderName,
      itemCount: (data.files || []).length,
      folderCount: folders.length,
      fileCount: files.length,
      nextPageToken: data.nextPageToken,
      hasMore: !!data.nextPageToken,
      retrievedAt: new Date().toISOString()
    };
  }

  // Create a new folder
  private async createFolder(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Creating folder via Google Drive API');

    const folderName = parameters.folder_name;
    if (!folderName) {
      throw new Error('folder_name is required');
    }

    // Build request body
    const requestBody: any = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder'
    };

    // Add parent folder if specified
    if (parameters.parent_folder_id) {
      requestBody.parents = [parameters.parent_folder_id];
    }

    // Add description if specified
    if (parameters.description) {
      requestBody.description = parameters.description;
    }

    const response = await fetch(`${this.googleApisUrl}/drive/v3/files`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData }, 'DEBUG: Create folder failed:', errorData);
      throw new Error(`Failed to create folder: ${response.status} - ${errorData}`);
    }

    const folder = await response.json();

    return {
      // Primary format (snake_case to match schema)
      folder_id: folder.id,
      folder_name: folder.name,
      web_view_link: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
      created_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      folderId: folder.id,
      folderName: folder.name,
      webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
      createdAt: new Date().toISOString()
    };
  }

  // Get existing folder by name or create if it doesn't exist (prevents duplicates)
  private async getOrCreateFolder(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Get or create folder via Google Drive API');

    const folderName = parameters.folder_name;
    if (!folderName) {
      throw new Error('folder_name is required');
    }

    // Build search query
    let query = `name='${folderName.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;

    // Add parent folder constraint if specified
    if (parameters.parent_folder_id) {
      query += ` and '${parameters.parent_folder_id}' in parents`;
    }

    // Search for existing folder
    const searchUrl = new URL(`${this.googleApisUrl}/drive/v3/files`);
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('pageSize', '1');
    searchUrl.searchParams.set('fields', 'files(id, name, webViewLink)');

    const searchResponse = await fetch(searchUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!searchResponse.ok) {
      const errorData = await searchResponse.text();
      this.logger.error({ err: errorData }, 'DEBUG: Folder search failed:', errorData);
      throw new Error(`Failed to search for folder: ${searchResponse.status} - ${errorData}`);
    }

    const searchData = await searchResponse.json();

    // If folder exists, return it
    if (searchData.files && searchData.files.length > 0) {
      const existingFolder = searchData.files[0];
      this.logger.debug({ folderId: existingFolder.id }, 'DEBUG: Found existing folder');

      return {
        // Primary format (snake_case to match schema)
        folder_id: existingFolder.id,
        folder_name: existingFolder.name,
        web_view_link: existingFolder.webViewLink || `https://drive.google.com/drive/folders/${existingFolder.id}`,
        parent_folder_id: parameters.parent_folder_id,
        created: false, // Folder already existed
        created_at: new Date().toISOString(),
        // Legacy format (camelCase for backward compatibility)
        folderId: existingFolder.id,
        folderName: existingFolder.name,
        webViewLink: existingFolder.webViewLink || `https://drive.google.com/drive/folders/${existingFolder.id}`,
        createdAt: new Date().toISOString()
      };
    }

    // Folder doesn't exist - create it
    this.logger.debug('DEBUG: Folder not found, creating new one');

    const requestBody: any = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder'
    };

    if (parameters.parent_folder_id) {
      requestBody.parents = [parameters.parent_folder_id];
    }

    if (parameters.description) {
      requestBody.description = parameters.description;
    }

    const createResponse = await fetch(`${this.googleApisUrl}/drive/v3/files`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(requestBody)
    });

    if (!createResponse.ok) {
      const errorData = await createResponse.text();
      this.logger.error({ err: errorData }, 'DEBUG: Create folder failed:', errorData);
      throw new Error(`Failed to create folder: ${createResponse.status} - ${errorData}`);
    }

    const newFolder = await createResponse.json();
    this.logger.debug({ folderId: newFolder.id }, 'DEBUG: Created new folder');

    return {
      // Primary format (snake_case to match schema)
      folder_id: newFolder.id,
      folder_name: newFolder.name,
      web_view_link: newFolder.webViewLink || `https://drive.google.com/drive/folders/${newFolder.id}`,
      parent_folder_id: parameters.parent_folder_id,
      created: true, // Folder was newly created
      created_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      folderId: newFolder.id,
      folderName: newFolder.name,
      webViewLink: newFolder.webViewLink || `https://drive.google.com/drive/folders/${newFolder.id}`,
      createdAt: new Date().toISOString()
    };
  }

  // Upload a file to Drive
  private async uploadFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Uploading file via Google Drive API');

    const fileName = parameters.file_name;
    const fileContent = parameters.file_content;

    if (!fileName) {
      throw new Error('file_name is required');
    }
    if (!fileContent) {
      throw new Error('file_content is required');
    }

    // Determine MIME type
    const mimeType = parameters.mime_type || 'application/octet-stream';

    // Build metadata
    const metadata: any = {
      name: fileName,
      mimeType: mimeType
    };

    // Add parent folder if specified
    if (parameters.folder_id) {
      metadata.parents = [parameters.folder_id];
    }

    // Add description if specified
    if (parameters.description) {
      metadata.description = parameters.description;
    }

    // Decode base64 content if needed
    let binaryContent: string;
    try {
      // Check if content is base64 encoded
      if (fileContent.match(/^[A-Za-z0-9+/]+=*$/)) {
        binaryContent = fileContent;
      } else {
        // Encode to base64 if not already encoded
        binaryContent = Buffer.from(fileContent).toString('base64');
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'DEBUG: Content encoding issue, using as-is');
      binaryContent = fileContent;
    }

    // Create multipart upload body
    const boundary = '-------314159265358979323846';
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    const multipartBody =
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      delimiter +
      `Content-Type: ${mimeType}\r\n` +
      'Content-Transfer-Encoding: base64\r\n\r\n' +
      binaryContent +
      closeDelimiter;

    const response = await fetch(`${this.googleApisUrl}/upload/drive/v3/files?uploadType=multipart`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Accept': 'application/json',
      },
      body: multipartBody
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData }, 'DEBUG: Upload file failed:', errorData);
      throw new Error(`Failed to upload file: ${response.status} - ${errorData}`);
    }

    const file = await response.json();

    return {
      // Primary format (snake_case to match schema)
      file_id: file.id,
      file_name: file.name,
      file_size: this.formatFileSize(file.size),
      mime_type: file.mimeType,
      web_view_link: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      uploaded_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: file.id,
      fileName: file.name,
      fileSize: this.formatFileSize(file.size),
      mimeType: file.mimeType,
      webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
      uploadedAt: new Date().toISOString()
    };
  }

  // Share a file with permissions
  private async shareFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Sharing file via Google Drive API');

    const fileId = parameters.file_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }

    // D-O1: decided once, before any request; throws rather than widen access.
    const permissionType: ShareType = resolveShareType(parameters.permission_type, parameters.email_addresses);

    const role = parameters.role || 'reader';

    // Build permission request
    const permission: any = {
      type: permissionType,
      role: role
    };

    // Add email addresses if specified (for user/group permissions)
    if (parameters.email_addresses && Array.isArray(parameters.email_addresses)) {
      // For user/group type, we need to create individual permissions
      if (permissionType === 'user' || permissionType === 'group') {
        /*
         * PROD-1b.3 (A7): Google emails every person or group a file is shared
         * with, so the whole list is checked once, before the first request. If
         * any address is refused, nothing is shared: a share whose mail was
         * silenced would still give that person access from a guarded
         * environment. An empty list creates nothing and mails nobody, and the
         * check refuses an empty list, so it is only asked about a real one.
         * With the guard off the check allows at once, so these requests are
         * exactly as before.
         */
        if (parameters.email_addresses.length > 0) {
          const verdict = checkOutboundRecipients(recipientsOf(parameters.email_addresses));
          if (!verdict.allowed) {
            this.logger.warn({ action: 'share_file', permissionType, ...refusalLogFields(verdict) }, SHARE_REFUSED_MESSAGE);
            return {
              allowlist_suppressed: true,
              status: 'not_shared',
              note: 'Not shared: this environment only shares with addresses on its email allow-list.',
              permission_ids: [],
              file_id: fileId,
              web_view_link: null,
              shared_with: [],
              shared_at: null,
              permissionIds: [],
              fileId: fileId,
              webViewLink: null,
              sharedWith: [],
              sharedAt: null
            };
          }
        }

        const permissionIds: string[] = [];
        const recipientCount: number = parameters.email_addresses.length;

        for (const email of parameters.email_addresses) {
          const userPermission = {
            type: permissionType,
            role: role,
            emailAddress: email
          };

          const response = await fetch(`${this.googleApisUrl}/drive/v3/files/${fileId}/permissions`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${connection.access_token}`,
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: JSON.stringify(userPermission)
          });

          if (!response.ok) {
            /*
             * PROD-1b.3 (question c): no address and no Google body, on every
             * environment. Only the status, Google's reason code and counts.
             *
             * The status stays in the text so the Google error mapper still
             * reads 401, 403, 404, 429 and 400 as before. It is deliberately
             * NOT written in the `… failed: NNN` frame: that frame is what the
             * base executor's refresh-and-retry reads, and a retry would rerun
             * this loop and share again with the people already done. No count
             * goes in the text either, because the mapper looks for those
             * status numbers anywhere in it.
             */
            const reason = shareFailureReason(await response.text());
            // One id is kept per success, so the failing address is the next one.
            const createdCount = permissionIds.length;
            this.logger.error(
              {
                action: 'share_file',
                permissionType,
                status: response.status,
                reason,
                position: createdCount + 1,
                recipientCount,
                createdCount
              },
              'Drive share failed for one recipient'
            );
            const kept = createdCount > 0 ? ' Recipients earlier in the list keep their access.' : '';
            throw new Error(`Failed to share file with a recipient: ${response.status} (${reason}).${kept}`);
          }

          const permissionData = await response.json();
          permissionIds.push(permissionData.id);
        }

        // Get file metadata for web view link
        const fileMetadata = await this.getFileMetadata(connection, { file_id: fileId });

        return {
          // Primary format (snake_case to match schema)
          permission_ids: permissionIds,
          file_id: fileId,
          web_view_link: fileMetadata.web_view_link,
          shared_with: parameters.email_addresses,
          shared_at: new Date().toISOString(),
          // Legacy format (camelCase for backward compatibility)
          permissionIds: permissionIds,
          fileId: fileId,
          webViewLink: fileMetadata.web_view_link,
          sharedWith: parameters.email_addresses,
          sharedAt: new Date().toISOString()
        };
      }
    }

    // Create single permission (for 'anyone' or 'domain' type)
    const response = await fetch(`${this.googleApisUrl}/drive/v3/files/${fileId}/permissions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(permission)
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData }, 'DEBUG: Share file failed:', errorData);
      throw new Error(`Failed to share file: ${response.status} - ${errorData}`);
    }

    const permissionData = await response.json();

    // Get file metadata for web view link
    const fileMetadata = await this.getFileMetadata(connection, { file_id: fileId });

    return {
      // Primary format (snake_case to match schema)
      permission_id: permissionData.id,
      file_id: fileId,
      web_view_link: fileMetadata.web_view_link,
      permission_type: permissionType,
      role: role,
      shared_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      permissionId: permissionData.id,
      fileId: fileId,
      webViewLink: fileMetadata.web_view_link,
      permissionType: permissionType,
      sharedAt: new Date().toISOString()
    };
  }

  // Move a file to a different folder.
  // True move by default: computes removeParents from the file's LIVE current parents
  // (fetched at run time), never assuming a single parent. remove_from_current_parents=false
  // is the add-to-folder escape hatch. If the file is already solely in the target, this is
  // an idempotent no-op (moved: false) and no PATCH is issued.
  private async moveFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Moving file via Google Drive API');

    const fileId = parameters.file_id;
    const targetFolderId = parameters.target_folder_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }
    if (!targetFolderId) {
      throw new Error('target_folder_id is required');
    }

    // Default to a true move (leave the current folder). Only an explicit `false` opts into
    // add-to-folder (keep existing parents) behaviour.
    const removeFromCurrent = parameters.remove_from_current_parents !== false;

    // Fetch the file's LIVE current parents so removeParents is computed from reality, not
    // an assumption of a single parent.
    const getUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    getUrl.searchParams.set('fields', 'id, name, parents, webViewLink');

    const getResponse = await fetch(getUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!getResponse.ok) {
      const errorData = await getResponse.text();
      this.logger.error({ err: errorData, status: getResponse.status }, 'Move file: failed to fetch current parents');
      throw new Error(`Failed to move file: ${getResponse.status} - ${errorData}`);
    }

    const currentFile = await getResponse.json();
    const currentParents: string[] = Array.isArray(currentFile.parents) ? currentFile.parents : [];
    const alreadyInTarget = currentParents.includes(targetFolderId);

    // Parents to strip: everything except the target, but only when doing a true move.
    const removeParents = removeFromCurrent ? currentParents.filter((p: string) => p !== targetFolderId) : [];

    // Idempotent no-op: file already sits in the target and there's nothing to remove.
    if (alreadyInTarget && removeParents.length === 0) {
      this.logger.debug({ fileId, targetFolderId }, 'Move file: already in target folder — no-op');
      const noopLink = currentFile.webViewLink || `https://drive.google.com/file/d/${fileId}/view`;
      return {
        // Primary format (snake_case to match schema)
        file_id: fileId,
        file_name: currentFile.name,
        parents: currentParents,
        previous_parents: currentParents,
        moved: false,
        web_view_link: noopLink,
        moved_at: new Date().toISOString(),
        // Legacy format (camelCase for backward compatibility)
        fileId: fileId,
        fileName: currentFile.name,
        previousParents: currentParents,
        webViewLink: noopLink,
        movedAt: new Date().toISOString(),
      };
    }

    const patchUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    patchUrl.searchParams.set('addParents', targetFolderId);
    if (removeParents.length > 0) {
      patchUrl.searchParams.set('removeParents', removeParents.join(','));
    }
    patchUrl.searchParams.set('fields', 'id, name, parents, webViewLink');

    const patchResponse = await fetch(patchUrl.toString(), {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({}),
    });

    if (!patchResponse.ok) {
      const errorData = await patchResponse.text();
      this.logger.error({ err: errorData, status: patchResponse.status }, 'Move file failed');
      throw new Error(`Failed to move file: ${patchResponse.status} - ${errorData}`);
    }

    const moved = await patchResponse.json();

    return {
      // Primary format (snake_case to match schema)
      file_id: moved.id,
      file_name: moved.name,
      parents: Array.isArray(moved.parents) ? moved.parents : [targetFolderId],
      previous_parents: currentParents,
      moved: true,
      web_view_link: moved.webViewLink || `https://drive.google.com/file/d/${moved.id}/view`,
      moved_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: moved.id,
      fileName: moved.name,
      previousParents: currentParents,
      webViewLink: moved.webViewLink || `https://drive.google.com/file/d/${moved.id}/view`,
      movedAt: new Date().toISOString(),
    };
  }

  // Rename a file. Fetches the current name first so previous_name can be reported,
  // then PATCHes the new name. Setting the name to its current value is a safe no-op to Google.
  private async renameFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Renaming file via Google Drive API');

    const fileId = parameters.file_id;
    const newName = parameters.new_name;
    if (!fileId) {
      throw new Error('file_id is required');
    }
    if (!newName) {
      throw new Error('new_name is required');
    }

    // Fetch the current name so we can report previous_name.
    const getUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    getUrl.searchParams.set('fields', 'id, name');

    const getResponse = await fetch(getUrl.toString(), {
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    if (!getResponse.ok) {
      const errorData = await getResponse.text();
      this.logger.error({ err: errorData, status: getResponse.status }, 'Rename file: failed to fetch current name');
      throw new Error(`Failed to rename file: ${getResponse.status} - ${errorData}`);
    }

    const currentFile = await getResponse.json();
    const previousName = currentFile.name;

    const patchUrl = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    patchUrl.searchParams.set('fields', 'id, name, webViewLink');

    const patchResponse = await fetch(patchUrl.toString(), {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({ name: newName }),
    });

    if (!patchResponse.ok) {
      const errorData = await patchResponse.text();
      this.logger.error({ err: errorData, status: patchResponse.status }, 'Rename file failed');
      throw new Error(`Failed to rename file: ${patchResponse.status} - ${errorData}`);
    }

    const renamed = await patchResponse.json();

    return {
      // Primary format (snake_case to match schema)
      file_id: renamed.id,
      file_name: renamed.name,
      previous_name: previousName,
      web_view_link: renamed.webViewLink || `https://drive.google.com/file/d/${renamed.id}/view`,
      renamed_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: renamed.id,
      fileName: renamed.name,
      previousName: previousName,
      webViewLink: renamed.webViewLink || `https://drive.google.com/file/d/${renamed.id}/view`,
      renamedAt: new Date().toISOString(),
    };
  }

  // Copy a file (always creates a NEW file — NOT idempotent). Optional new_name and
  // target_folder_id. Recurring runs produce duplicates by design.
  private async copyFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Copying file via Google Drive API');

    const fileId = parameters.file_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }

    const requestBody: any = {};
    if (parameters.new_name) {
      requestBody.name = parameters.new_name;
    }
    if (parameters.target_folder_id) {
      requestBody.parents = [parameters.target_folder_id];
    }

    const url = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}/copy`);
    url.searchParams.set('fields', 'id, name, parents, webViewLink, mimeType');

    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Copy file failed');
      throw new Error(`Failed to copy file: ${response.status} - ${errorData}`);
    }

    const copy = await response.json();

    return {
      // Primary format (snake_case to match schema)
      file_id: copy.id,
      file_name: copy.name,
      source_file_id: fileId,
      mime_type: copy.mimeType,
      parents: Array.isArray(copy.parents) ? copy.parents : [],
      web_view_link: copy.webViewLink || `https://drive.google.com/file/d/${copy.id}/view`,
      copied_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: copy.id,
      fileName: copy.name,
      sourceFileId: fileId,
      mimeType: copy.mimeType,
      webViewLink: copy.webViewLink || `https://drive.google.com/file/d/${copy.id}/view`,
      copiedAt: new Date().toISOString(),
    };
  }

  // Delete a file — TRASH-BY-DEFAULT. Implemented as files.update { trashed: true }, NEVER a
  // hard DELETE. Confirmations are advisory in the executor (base only logs "would be handled
  // via UI"), so non-destructive behaviour is enforced here in code: this method always trashes.
  private async deleteFile(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Trashing file via Google Drive API');

    const fileId = parameters.file_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }

    // Soft delete only: PATCH trashed:true. A hard `DELETE /files/{id}` is intentionally never
    // issued — trashed files are restorable from Google Drive Trash for 30 days.
    const url = new URL(`${this.googleApisUrl}/drive/v3/files/${fileId}`);
    url.searchParams.set('fields', 'id, name, trashed');

    const response = await fetch(url.toString(), {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({ trashed: true }),
    });

    if (!response.ok) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Delete (trash) file failed');
      throw new Error(`Failed to delete file: ${response.status} - ${errorData}`);
    }

    const trashedFile = await response.json();

    return {
      // Primary format (snake_case to match schema)
      file_id: trashedFile.id || fileId,
      file_name: trashedFile.name,
      trashed: true,
      restorable: true,
      trashed_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: trashedFile.id || fileId,
      fileName: trashedFile.name,
      trashedAt: new Date().toISOString(),
    };
  }

  // Revoke a single sharing permission (inverse of share_file). DELETE permissions/{id} returns
  // 204 on success. A 404 (permission already gone) is treated as success with already_absent:true
  // to preserve idempotency — never thrown. Uses raw fetch, so 204/404 are detected here directly.
  private async revokeAccess(connection: any, parameters: any): Promise<any> {
    this.logger.debug('DEBUG: Revoking file access via Google Drive API');

    const fileId = parameters.file_id;
    const permissionId = parameters.permission_id;
    if (!fileId) {
      throw new Error('file_id is required');
    }
    if (!permissionId) {
      throw new Error('permission_id is required');
    }

    const url = `${this.googleApisUrl}/drive/v3/files/${fileId}/permissions/${permissionId}`;

    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${connection.access_token}`,
        'Accept': 'application/json',
      },
    });

    // 404 → the permission is already gone. Idempotent success, not a hard error.
    const alreadyAbsent = response.status === 404;

    if (!response.ok && !alreadyAbsent) {
      const errorData = await response.text();
      this.logger.error({ err: errorData, status: response.status }, 'Revoke access failed');
      throw new Error(`Failed to revoke access: ${response.status} - ${errorData}`);
    }

    return {
      // Primary format (snake_case to match schema)
      file_id: fileId,
      permission_id: permissionId,
      revoked: true,
      already_absent: alreadyAbsent,
      revoked_at: new Date().toISOString(),
      // Legacy format (camelCase for backward compatibility)
      fileId: fileId,
      permissionId: permissionId,
      alreadyAbsent: alreadyAbsent,
      revokedAt: new Date().toISOString(),
    };
  }

  // Private helper methods

  // Build query for list_files action
  private buildListQuery(parameters: any): string {
    const conditions: string[] = [];
    
    // Folder filter
    if (parameters.folder_id) {
      conditions.push(`'${parameters.folder_id}' in parents`);
    }
    
    // File type filters
    if (parameters.file_types && parameters.file_types.length > 0 && !parameters.file_types.includes('all')) {
      const mimeTypes = this.fileTypesToMimeTypes(parameters.file_types);
      if (mimeTypes.length > 0) {
        const mimeQuery = mimeTypes.map(mt => `mimeType = '${mt}'`).join(' or ');
        conditions.push(`(${mimeQuery})`);
      }
    }
    
    // Trashed filter
    if (!parameters.include_trashed) {
      conditions.push('trashed = false');
    }
    
    return conditions.join(' and ');
  }

  // Convert file types to MIME types
  private fileTypesToMimeTypes(fileTypes: string[]): string[] {
    const mimeTypeMap: Record<string, string> = {
      'document': 'application/vnd.google-apps.document',
      'spreadsheet': 'application/vnd.google-apps.spreadsheet',
      'presentation': 'application/vnd.google-apps.presentation',
      'pdf': 'application/pdf',
      'image': 'image/',
      'video': 'video/',
      'folder': 'application/vnd.google-apps.folder'
    };

    return fileTypes
      .map(ft => {
        if (mimeTypeMap[ft]) return mimeTypeMap[ft];
        if (ft.includes('/')) {
          this.logger.warn({ fileType: ft }, 'D-B26: file_types value is a raw MIME type — accepted but should use friendly name from plugin schema enum');
          return ft;
        }
        this.logger.warn({ fileType: ft }, 'D-B26: Unknown file_types value — not in friendly-name map and not a MIME type, skipping');
        return null;
      })
      .filter((mt): mt is string => mt !== null);
  }

  // Convert MIME type to friendly file type
  private mimeTypeToFileType(mimeType: string): string {
    if (mimeType === 'application/vnd.google-apps.folder') return 'folder';
    if (mimeType === 'application/vnd.google-apps.document') return 'document';
    if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'spreadsheet';
    if (mimeType === 'application/vnd.google-apps.presentation') return 'presentation';
    if (mimeType === 'application/pdf') return 'pdf';
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('text/')) return 'text';
    return 'file';
  }

  // Format file size
  private formatFileSize(bytes: string | number | undefined): string {
    if (!bytes) return '0 B';
    const size = typeof bytes === 'string' ? parseInt(bytes) : bytes;
    
    const units = ['B', 'KB', 'MB', 'GB'];
    let unitIndex = 0;
    let fileSize = size;
    
    while (fileSize >= 1024 && unitIndex < units.length - 1) {
      fileSize /= 1024;
      unitIndex++;
    }
    
    return `${fileSize.toFixed(2)} ${units[unitIndex]}`;
  }  

  // Override to handle Drive-specific errors
  protected mapGoogleServiceSpecificError(error: any, commonErrors: Record<string, string>): string | null {
    if (error.message?.includes('too large')) {
      return commonErrors.file_too_large || error.message;
    }

    if (error.message?.includes('export') || error.message?.includes('unsupported')) {
      return commonErrors.export_failed || commonErrors.unsupported_format || error.message;
    }

    // Return null to fall back to common Google error handling
    return null;
  }  

  protected async performConnectionTest(connection: any): Promise<any> {
    // Test with a simple API call (get about info)
      const response = await fetch(`${this.googleApisUrl}/drive/v3/about?fields=user,storageQuota`, {
        headers: {
          'Authorization': `Bearer ${connection.access_token}`,
          'Accept': 'application/json',
        },
      });

      if (!response.ok) {
        return {
          success: false,
          error: 'connection_test_failed',
          message: `Google Drive connection test failed: ${response.status}`
        };
      }

      const aboutData = await response.json();
      
      return {
        success: true,
        data: {
          user: aboutData.user?.displayName || aboutData.user?.emailAddress,
          email: aboutData.user?.emailAddress,
          storage_limit: this.formatFileSize(aboutData.storageQuota?.limit),
          storage_used: this.formatFileSize(aboutData.storageQuota?.usage)
        },
        message: `Google Drive connection active for ${aboutData.user?.emailAddress}`
      };
  }

  /**
   * List all available folders for dynamic dropdown options
   * This method is called by the fetch-options API route
   */
  async list_folders(connection: any, options: { page?: number; limit?: number } = {}): Promise<Array<{value: string; label: string; description?: string; icon?: string; group?: string}>> {
    try {
      const { limit = 100 } = options;

      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set('q', "mimeType='application/vnd.google-apps.folder' and trashed=false");
      url.searchParams.set('fields', 'files(id,name,modifiedTime,owners)');
      url.searchParams.set('pageSize', limit.toString());
      url.searchParams.set('orderBy', 'modifiedTime desc');

      const response = await fetch(url.toString(), {
        headers: {
          'Authorization': `Bearer ${connection.access_token}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Google Drive API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      if (!data.files || !Array.isArray(data.files)) {
        return [];
      }

      // Transform to option format
      return data.files.map((file: any) => ({
        value: file.id,
        label: file.name,
        description: file.owners?.[0]?.displayName ? `Owner: ${file.owners[0].displayName}` : undefined,
        icon: '📁',
        group: 'My Folders',
      }));

    } catch (error: any) {
      this.logger.error({ err: error }, 'Error listing Google Drive folders for options');
      throw error;
    }
  }

  /**
   * List all available files for dynamic dropdown options
   * This method is called by the fetch-options API route
   */
  async list_files(connection: any, options: { page?: number; limit?: number } = {}): Promise<Array<{value: string; label: string; description?: string; icon?: string; group?: string}>> {
    try {
      const { limit = 100 } = options;

      const url = new URL('https://www.googleapis.com/drive/v3/files');
      url.searchParams.set('q', "trashed=false and mimeType!='application/vnd.google-apps.folder'");
      url.searchParams.set('fields', 'files(id,name,mimeType,modifiedTime,owners)');
      url.searchParams.set('pageSize', limit.toString());
      url.searchParams.set('orderBy', 'modifiedTime desc');

      const response = await fetch(url.toString(), {
        headers: {
          'Authorization': `Bearer ${connection.access_token}`,
        },
      });

      if (!response.ok) {
        throw new Error(`Google Drive API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();

      if (!data.files || !Array.isArray(data.files)) {
        return [];
      }

      // Helper to get icon based on mime type
      const getFileIcon = (mimeType: string): string => {
        if (mimeType.includes('spreadsheet')) return '📊';
        if (mimeType.includes('document')) return '📄';
        if (mimeType.includes('presentation')) return '📊';
        if (mimeType.includes('image')) return '🖼️';
        if (mimeType.includes('video')) return '🎥';
        if (mimeType.includes('audio')) return '🎵';
        if (mimeType.includes('pdf')) return '📕';
        return '📄';
      };

      // Transform to option format
      return data.files.map((file: any) => ({
        value: file.id,
        label: file.name,
        description: file.owners?.[0]?.displayName ? `Owner: ${file.owners[0].displayName}` : undefined,
        icon: getFileIcon(file.mimeType),
        group: 'My Files',
      }));

    } catch (error: any) {
      this.logger.error({ err: error }, 'Error listing Google Drive files for options');
      throw error;
    }
  }
}