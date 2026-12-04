// apps/client/src/modules/dev-tools/feed-data-tool/components/HostedSftpSourceForm.tsx

import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, FileSearch, RefreshCw } from 'lucide-react';
import Papa from 'papaparse';
import env from '@/config/env';
import { Alert, Button, ConfirmDialog, CopyButton, FormField, IconButton, Input, Spinner, Textarea } from '@/components/ui';
import { validateHostedFileName } from '@argos/types';
import type { HostedImportFileStatus, HostedSftpCredentials, HostedSftpSourceValue } from '@argos/types';

interface HostedSftpSourceFormProps {
  /** Edit mode: enables "Check for file". */
  importId?: number | null;
  initialValue?: HostedSftpSourceValue;
  /** The wizard's current delimiter ('' = auto). */
  delimiter?: string;
  /** null while credentials are loading or failed to load. */
  onChange: (value: HostedSftpSourceValue | null) => void;
  /** Header row of the optional sample file. */
  onSampleHeaders: (headers: string[] | undefined) => void;
}

const API = `${env.API_URL}/api/dev-tools/feed-data-tool`;
const DEFAULT_FILE_NAME = 'feed.csv';
const SAMPLE_BYTES = 65536;

async function requestImportCredentials(): Promise<HostedSftpCredentials> {
  const res = await fetch(`${API}/file-destination/hosted-credentials`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'import' }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || 'Failed to generate StatBid SFTP credentials');
  return json.data as HostedSftpCredentials;
}

const formatBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

/** A read-only value with a copy button beside it. */
const CopyField: React.FC<{ label: string; value: string; secret?: boolean }> = ({ label, value, secret }) => {
  const [shown, setShown] = useState(false);
  return (
    <FormField label={label}>
      {({ id }) => (
        <div className="flex items-center gap-xs">
          <Input
            id={id}
            readOnly
            type={secret && !shown ? 'password' : 'text'}
            value={value}
            className="font-mono bg-container-grey"
          />
          {secret && (
            <IconButton
              icon={shown ? <EyeOff className="w-4 h-4" strokeWidth={1.3} /> : <Eye className="w-4 h-4" strokeWidth={1.3} />}
              label={shown ? 'Hide password' : 'Show password'}
              onClick={() => setShown(s => !s)}
            />
          )}
          <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
        </div>
      )}
    </FormField>
  );
};

const HostedSftpSourceForm: React.FC<HostedSftpSourceFormProps> = ({
  importId,
  initialValue,
  delimiter,
  onChange,
  onSampleHeaders,
}) => {
  const [creds, setCreds] = useState<{ host: string; username: string; password: string } | null>(
    initialValue
      ? { host: initialValue.sftpHost, username: initialValue.sftpUser, password: initialValue.sftpPassword }
      : null
  );
  const [sshPublicKey, setSshPublicKey] = useState(initialValue?.sshPublicKey ?? '');
  const [fileName, setFileName] = useState(initialValue?.sftpPath ?? DEFAULT_FILE_NAME);
  const [credsError, setCredsError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [sampleFile, setSampleFile] = useState<File | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [fileStatus, setFileStatus] = useState<HostedImportFileStatus | null>(null);
  const [fileStatusError, setFileStatusError] = useState<string | null>(null);

  // Ask for a login once, and only when there is none to start from.
  const requested = useRef(false);
  const loadCredentials = async () => {
    setCredsError(null);
    try {
      const c = await requestImportCredentials();
      setCreds({ host: c.host, username: c.username, password: c.password });
    } catch (e) {
      setCredsError(e instanceof Error ? e.message : 'Failed to generate StatBid SFTP credentials');
    }
  };
  useEffect(() => {
    if (creds || requested.current) return;
    requested.current = true;
    void loadCredentials();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  useEffect(() => {
    if (!creds) {
      onChange(null);
      return;
    }
    onChange({
      sftpMode: 'statbid_hosted',
      sftpHost: creds.host,
      sftpPort: 22,
      sftpUser: creds.username,
      sftpPassword: creds.password,
      sshPublicKey: sshPublicKey.trim() || undefined,
      sftpPath: fileName.trim(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onChange is a fresh closure each render
  }, [creds, sshPublicKey, fileName]);

  // Header row of the sample file, re-read when the delimiter changes. Nothing is uploaded.
  useEffect(() => {
    if (!sampleFile) return;
    let cancelled = false;
    setSampleError(null);
    sampleFile
      .slice(0, SAMPLE_BYTES)
      .text()
      .then(text => {
        if (cancelled) return;
        const result = Papa.parse<string[]>(text, { preview: 1, delimiter: delimiter || '' });
        const headers = result.data[0];
        if (!headers || headers.length === 0) {
          setSampleError('No header row found in the sample file.');
          onSampleHeaders(undefined);
          return;
        }
        onSampleHeaders(headers);
      })
      .catch(() => {
        if (!cancelled) setSampleError('Could not read the sample file.');
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onSampleHeaders is a fresh closure each render
  }, [sampleFile, delimiter]);

  const regeneratePassword = async () => {
    setConfirmRegenerate(false);
    if (!creds) return;
    setCredsError(null);
    setRegenerating(true);
    try {
      const c = await requestImportCredentials();
      // Keep the username — only the password is replaced.
      setCreds({ ...creds, password: c.password });
    } catch (e) {
      setCredsError(e instanceof Error ? e.message : 'Failed to generate a new password');
    } finally {
      setRegenerating(false);
    }
  };

  const checkForFile = async () => {
    if (!importId) return;
    setChecking(true);
    setFileStatus(null);
    setFileStatusError(null);
    try {
      const res = await fetch(`${API}/imports/${importId}/hosted-file`, { credentials: 'include' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Could not check for the file');
      setFileStatus(json.data as HostedImportFileStatus);
    } catch (e) {
      setFileStatusError(e instanceof Error ? e.message : 'Could not check for the file');
    } finally {
      setChecking(false);
    }
  };

  const fileNameError = validateHostedFileName(fileName);

  if (!creds) {
    return credsError ? (
      <Alert
        variant="error"
        title="Could not get a StatBid SFTP login"
        action={<Button variant="secondary" size="sm" onClick={() => void loadCredentials()}>Try again</Button>}
      >
        {credsError}
      </Alert>
    ) : (
      <Spinner label="Generating a StatBid SFTP login…" />
    );
  }

  return (
    <div className="max-w-xl space-y-md-2">
      <p className="text-body-sm text-text-subtitle">
        Share these details with whoever uploads the file. Argos reads the file from StatBid&apos;s SFTP server on each run.
      </p>

      <CopyField label="Host" value={creds.host} />
      <CopyField label="Port" value="22" />
      <CopyField label="Username" value={creds.username} />
      <div className="space-y-xs">
        <CopyField label="Password" value={creds.password} secret />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={<RefreshCw className="w-4 h-4" strokeWidth={1.3} />}
          onClick={() => setConfirmRegenerate(true)}
          isLoading={regenerating}
        >
          Generate new password
        </Button>
      </div>
      <ConfirmDialog
        open={confirmRegenerate}
        onCancel={() => setConfirmRegenerate(false)}
        onConfirm={() => void regeneratePassword()}
        title="Generate a new password?"
        message="After you save, anyone using the current password will be locked out."
        confirmLabel="Generate new password"
        destructive={false}
      />
      {credsError && <Alert variant="error">{credsError}</Alert>}

      <FormField
        label="SSH public key"
        hint="Optional. Lets the uploader sign in with a key instead of the password."
      >
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            value={sshPublicKey}
            onChange={e => setSshPublicKey(e.target.value)}
            placeholder="ssh-ed25519 AAAA…"
            className="font-mono"
          />
        )}
      </FormField>

      <FormField
        label="File name"
        required
        error={fileNameError ?? undefined}
        hint="The file the uploader puts in their SFTP folder, e.g. feed.csv."
      >
        {({ id, invalid, describedBy }) => (
          <Input
            id={id}
            invalid={invalid}
            aria-describedby={describedBy}
            value={fileName}
            onChange={e => setFileName(e.target.value)}
            placeholder={DEFAULT_FILE_NAME}
          />
        )}
      </FormField>

      <FormField
        label="Sample file"
        error={sampleError ?? undefined}
        hint="Optional. Pick a local copy to read its column names now; it is not uploaded."
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            type="file"
            aria-describedby={describedBy}
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
            onChange={e => {
              const file = e.target.files?.[0] ?? null;
              setSampleFile(file);
              if (!file) onSampleHeaders(undefined);
            }}
          />
        )}
      </FormField>

      {importId && (
        <div className="space-y-xs">
          <Button
            variant="secondary"
            leftIcon={<FileSearch className="w-4 h-4" strokeWidth={1.3} />}
            onClick={() => void checkForFile()}
            isLoading={checking}
          >
            Check for file
          </Button>
          <p className="text-body-xs text-text-caption">Checks the saved file name and login, not unsaved changes.</p>
          {fileStatusError && <Alert variant="error">{fileStatusError}</Alert>}
          {fileStatus && (fileStatus.exists ? (
            <Alert variant="success" title="File found">
              {fileStatus.objectPath}
              {fileStatus.size !== null && ` · ${formatBytes(fileStatus.size)}`}
              {fileStatus.updatedAt && ` · uploaded ${new Date(fileStatus.updatedAt).toLocaleString()}`}
            </Alert>
          ) : (
            <Alert variant="info">Nothing uploaded yet to {fileStatus.objectPath}</Alert>
          ))}
        </div>
      )}
    </div>
  );
};

export default HostedSftpSourceForm;
