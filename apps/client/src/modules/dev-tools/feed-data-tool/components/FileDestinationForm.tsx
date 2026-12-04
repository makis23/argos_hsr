// apps/client/src/modules/dev-tools/feed-data-tool/components/FileDestinationForm.tsx

import React, { useState, useRef, useEffect } from 'react';
import { CheckCircle2, XCircle, Loader2, Eye, EyeOff, Copy, Check, RefreshCw } from 'lucide-react';
import env from '@/config/env';
import {
  DEFAULT_FILE_EXPORT_PORTS,
  DEFAULT_XML_ROOT_ELEMENT,
  FILE_EXPORT_PROTOCOL_LABELS,
  FILE_MAPPING_PRESETS,
  FILE_WRAP_TEXT_MAX_LENGTH,
  splitHostPort,
} from '@argos/types';
import type {
  FileConnectionTestResult,
  FileDestinationConfig,
  FileExportFormat,
  FileExportProtocol,
  HostedSftpConfigResponse,
  HostedSftpCredentials,
} from '@argos/types';

export const EMPTY_FILE_DESTINATION: FileDestinationConfig = {
  protocol: 'sftp',
  host: '',
  port: DEFAULT_FILE_EXPORT_PORTS.sftp,
  username: '',
  password: '',
  filePath: '',
  format: 'csv',
  compression: 'none',
  mappingPreset: 'free_form',
  columns: [],
};

interface FileDestinationFormProps {
  value: FileDestinationConfig;
  onChange: (next: FileDestinationConfig) => void;
  /** Preset is chosen at creation; afterwards columns are edited in Field Mapping. */
  showPreset: boolean;
}

const inputClass = "w-full px-3 py-2 text-body-sm text-text-primary dark:text-text-primary-dark bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus:outline-none focus:ring-2 focus:ring-brand-primary font-inter";
const labelClass = "block text-body-sm font-medium text-text-primary dark:text-text-primary-dark mb-1.5 font-inter";
const Required = () => <span className="text-brand-error dark:text-brand-error-dark">*</span>;

/** A read-only field (host/port/username under hosted SFTP) with a copy button. */
const ReadOnlyField: React.FC<{ value: string; copied: boolean; onCopy: () => void }> = ({ value, copied, onCopy }) => (
  <div className="relative">
    <input
      type="text"
      readOnly
      value={value}
      className={`${inputClass} font-mono pr-9 bg-container-grey dark:bg-container-grey-dark cursor-default`}
    />
    <button
      type="button"
      onClick={onCopy}
      className="absolute right-2 top-1/2 -translate-y-1/2 text-icon-primary dark:text-icon-primary-dark"
      aria-label="Copy"
    >
      {copied ? <Check className="w-4 h-4" strokeWidth={1.3} /> : <Copy className="w-4 h-4" strokeWidth={1.3} />}
    </button>
  </div>
);

const FileDestinationForm: React.FC<FileDestinationFormProps> = ({ value, onChange, showPreset }) => {
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<FileConnectionTestResult | null>(null);
  const [hostedConfig, setHostedConfig] = useState<HostedSftpConfigResponse | null>(null);
  const [acquiringHosted, setAcquiringHosted] = useState(false);
  const [regeneratingPassword, setRegeneratingPassword] = useState(false);
  const [hostedError, setHostedError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  // Kept as a raw string so clearing the field doesn't snap back to the
  // protocol default on every keystroke; only a valid 1-65535 integer is
  // pushed up via onChange, and blur restores the default if left invalid/empty.
  const [portText, setPortText] = useState(String(value.port));
  const lastSyncedPort = useRef(value.port);
  if (value.port !== lastSyncedPort.current) {
    lastSyncedPort.current = value.port;
    if (Number(portText) !== value.port) setPortText(String(value.port));
  }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/hosted-config`, {
          credentials: 'include',
        });
        const json = await res.json();
        if (json.success) setHostedConfig(json.data as HostedSftpConfigResponse);
      } catch {
        // Hosted SFTP simply won't be offered if this fails.
      }
    })();
  }, []);

  const isHosted = value.protocol === 'statbid_sftp';
  const hostedAvailable = hostedConfig?.enabled === true;
  // Keep the current option selectable even if hosted SFTP was since disabled,
  // so an existing hosted export doesn't lose its selected protocol option.
  const hostedOptionVisible = hostedAvailable || isHosted;

  const set = <K extends keyof FileDestinationConfig>(key: K, v: FileDestinationConfig[K]) => {
    setTestResult(null);
    onChange({ ...value, [key]: v });
  };

  const setFormat = (format: FileExportFormat) => {
    setTestResult(null);
    onChange(format === 'xml'
      ? { ...value, format, xmlRootElement: value.xmlRootElement || DEFAULT_XML_ROOT_ELEMENT }
      : { ...value, format });
  };

  const copyToClipboard = async (text: string, field: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(prev => (prev === field ? null : prev)), 1500);
    } catch {
      // Clipboard access can be denied; nothing to fall back to here.
    }
  };

  const switchToHostedSftp = async () => {
    setTestResult(null);
    setHostedError(null);
    // Switching is only reachable when not already hosted (the button is
    // hidden once isHosted, and the select only reaches this branch on a
    // protocol change), so this always mints a fresh login — never reuses
    // whatever host/username/password the form happened to have typed in for
    // a different protocol.
    setAcquiringHosted(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/hosted-credentials`, {
        method: 'POST',
        credentials: 'include',
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to generate hosted credentials');
      const creds = json.data as HostedSftpCredentials;
      onChange({
        ...value,
        protocol: 'statbid_sftp',
        host: creds.host,
        port: creds.port,
        username: creds.username,
        password: creds.password,
        sshPublicKey: undefined,
      });
    } catch (e) {
      setHostedError(e instanceof Error ? e.message : 'Failed to generate hosted credentials');
    } finally {
      setAcquiringHosted(false);
    }
  };

  const regenerateHostedPassword = async () => {
    if (!confirm('After you save, anyone using the current password will be locked out. Continue?')) return;
    setHostedError(null);
    setRegeneratingPassword(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/hosted-credentials`, {
        method: 'POST',
        credentials: 'include',
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Failed to regenerate password');
      const creds = json.data as HostedSftpCredentials;
      // Keep the existing username — only the password is replaced.
      set('password', creds.password);
    } catch (e) {
      setHostedError(e instanceof Error ? e.message : 'Failed to regenerate password');
    } finally {
      setRegeneratingPassword(false);
    }
  };

  const setProtocol = (protocol: FileExportProtocol) => {
    setTestResult(null);
    setHostedError(null);
    if (protocol === 'statbid_sftp') {
      void switchToHostedSftp();
      return;
    }
    if (isHosted) {
      // Leaving hosted mode: the user types their own destination now.
      onChange({
        ...value,
        protocol,
        host: '',
        username: '',
        password: '',
        sshPublicKey: undefined,
        port: DEFAULT_FILE_EXPORT_PORTS[protocol],
      });
      return;
    }
    // Follow the protocol's default port unless the user set a custom one.
    const wasDefault = value.port === DEFAULT_FILE_EXPORT_PORTS[value.protocol];
    onChange({ ...value, protocol, port: wasDefault ? DEFAULT_FILE_EXPORT_PORTS[protocol] : value.port });
  };

  // "ftp.example.com:22" pasted into Host → split into host + port.
  const handleHostBlur = () => {
    const { host, port } = splitHostPort(value.host, value.port);
    if (host !== value.host || port !== value.port) onChange({ ...value, host, port });
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const { host, port } = splitHostPort(value.host, value.port);
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/file-destination/test-connection`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol: value.protocol,
          host,
          port,
          username: value.username,
          password: value.password,
          filePath: value.filePath,
          compression: value.compression,
        }),
      });
      const json = await res.json();
      setTestResult(json.success ? json.data : { ok: false, message: json.error || 'Test failed' });
    } catch (e) {
      setTestResult({ ok: false, message: e instanceof Error ? e.message : 'Test failed' });
    } finally {
      setTesting(false);
    }
  };

  const gzHint = value.compression === 'gzip' && value.filePath && !value.filePath.toLowerCase().endsWith('.gz');

  // Same rule as the server's remoteFilePath: gzip compression appends .gz to
  // the uploaded name unless it's already there. The summary is a preview of
  // what actually lands in the folder, so it must match, not just echo filePath.
  const uploadedFilePath =
    value.compression === 'gzip' && value.filePath && !value.filePath.toLowerCase().endsWith('.gz')
      ? `${value.filePath}.gz`
      : value.filePath;

  return (
    <div className="space-y-4">
      {showPreset && (
        <div>
          <label className={labelClass}>Field mapping preset</label>
          <select
            value={value.mappingPreset}
            onChange={e => set('mappingPreset', e.target.value as FileDestinationConfig['mappingPreset'])}
            className={inputClass}
          >
            {FILE_MAPPING_PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select>
          <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
            {FILE_MAPPING_PRESETS.find(p => p.key === value.mappingPreset)?.description}
          </p>
        </div>
      )}

      <div className="border-t border-border dark:border-border-dark pt-4">
        <p className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide mb-3 font-inter">
          File settings
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={labelClass}>Format</label>
          <select value={value.format} onChange={e => setFormat(e.target.value as FileExportFormat)} className={inputClass}>
            <option value="csv">CSV (comma)</option>
            <option value="tsv">TSV (tab)</option>
            <option value="xml">XML</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>File Compression</label>
          <select value={value.compression} onChange={e => set('compression', e.target.value as FileDestinationConfig['compression'])} className={inputClass}>
            <option value="none">None</option>
            <option value="gzip">gzip (.gz)</option>
          </select>
        </div>
      </div>

      {value.format === 'xml' && (
        <div>
          <label className={labelClass}>Root element <Required /></label>
          <input
            type="text"
            placeholder={DEFAULT_XML_ROOT_ELEMENT}
            value={value.xmlRootElement ?? ''}
            onChange={e => set('xmlRootElement', e.target.value)}
            className={`${inputClass} font-mono`}
          />
          <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
            The element that wraps every record. In Field Mapping, name each column as Record/field, e.g. Product/id, to write
            {' <Product><id>…</id></Product>'}.
          </p>
        </div>
      )}

      <div>
        <label className={labelClass}>File name <Required /></label>
        <input
          type="text"
          placeholder={isHosted ? `feed.${value.format}` : `/uploads/feed.${value.format}`}
          value={value.filePath}
          onChange={e => set('filePath', e.target.value)}
          className={`${inputClass} font-mono`}
        />
        <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
          {isHosted
            ? "Path inside this export's folder, e.g. feed.csv or incoming/feed.csv."
            : 'The path on the server the file is written to, using / between folders — e.g. incoming_folder/my_directory/file_name.csv. Overwritten on every run.'}
          {gzHint && ' ".gz" will be added to the name.'}
        </p>
      </div>

      <div className="border-t border-border dark:border-border-dark pt-4">
        <p className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide mb-3 font-inter">
          Options
        </p>
      </div>

      <div>
        <label className={labelClass}>File Header</label>
        <textarea
          value={value.fileHeader ?? ''}
          onChange={e => set('fileHeader', e.target.value || undefined)}
          placeholder="File Header"
          rows={4}
          maxLength={FILE_WRAP_TEXT_MAX_LENGTH}
          className={`${inputClass} font-mono resize-y`}
        />
        <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
          Written exactly as typed above the column header row.
        </p>
      </div>

      <div>
        <label className={labelClass}>File Footer</label>
        <textarea
          value={value.fileFooter ?? ''}
          onChange={e => set('fileFooter', e.target.value || undefined)}
          placeholder="File Footer"
          rows={2}
          maxLength={FILE_WRAP_TEXT_MAX_LENGTH}
          className={`${inputClass} font-mono resize-y`}
        />
        <p className="text-xs text-text-caption dark:text-text-caption-dark mt-1.5 font-inter">
          Written exactly as typed after the last row.
        </p>
      </div>

      <div className="border-t border-border dark:border-border-dark pt-4">
        <p className="text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase tracking-wide mb-3 font-inter">
          Destination settings
        </p>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div>
          <label className={labelClass}>Export Protocol</label>
          <select value={value.protocol} onChange={e => setProtocol(e.target.value as FileExportProtocol)} className={inputClass}>
            <option value="sftp">{FILE_EXPORT_PROTOCOL_LABELS.sftp}</option>
            <option value="ftp">{FILE_EXPORT_PROTOCOL_LABELS.ftp}</option>
            <option value="ftps">FTPS (FTP over TLS)</option>
            {hostedOptionVisible && <option value="statbid_sftp">StatBid SFTP (hosted)</option>}
          </select>
          {hostedAvailable && !isHosted && (
            <button
              type="button"
              onClick={() => void switchToHostedSftp()}
              disabled={acquiringHosted}
              className="mt-1.5 text-body-xs font-medium font-inter text-brand-primary dark:text-brand-primary-dark hover:underline disabled:opacity-50 disabled:no-underline flex items-center gap-1"
            >
              {acquiringHosted && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Use StatBid SFTP
            </button>
          )}
        </div>
        <div className="col-span-2 grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <label className={labelClass}>Host <Required /></label>
            {isHosted ? (
              <ReadOnlyField value={value.host} copied={copiedField === 'host'} onCopy={() => copyToClipboard(value.host, 'host')} />
            ) : (
              <input
                type="text"
                placeholder="ftp.example.com"
                value={value.host}
                onChange={e => set('host', e.target.value)}
                onBlur={handleHostBlur}
                className={`${inputClass} font-mono`}
              />
            )}
          </div>
          <div>
            <label className={labelClass}>Port</label>
            {isHosted ? (
              <ReadOnlyField value={String(value.port)} copied={copiedField === 'port'} onCopy={() => copyToClipboard(String(value.port), 'port')} />
            ) : (
              <input
                type="number"
                min={1}
                max={65535}
                value={portText}
                onChange={e => {
                  const text = e.target.value;
                  setPortText(text);
                  const parsed = Number(text);
                  if (text.trim() !== '' && Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
                    set('port', parsed);
                  }
                }}
                onBlur={() => {
                  const parsed = Number(portText);
                  if (portText.trim() === '' || !Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
                    const fallback = DEFAULT_FILE_EXPORT_PORTS[value.protocol];
                    setPortText(String(fallback));
                    set('port', fallback);
                  }
                }}
                className={`${inputClass} font-mono`}
              />
            )}
          </div>
        </div>
      </div>

      {isHosted && hostedConfig && !hostedConfig.enabled && (
        <p className="text-xs text-brand-warning dark:text-brand-warning-dark font-inter">
          Hosted SFTP is not configured on this environment.
        </p>
      )}

      {hostedError && (
        <p className="text-xs text-brand-error dark:text-brand-error-dark font-inter">{hostedError}</p>
      )}

      {value.protocol === 'ftp' && (
        <p className="text-xs text-brand-warning dark:text-brand-warning-dark font-inter">
          Plain FTP sends the password and file unencrypted. Use SFTP or FTPS if the partner supports it.
        </p>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={labelClass}>Username <Required /></label>
          {isHosted ? (
            <ReadOnlyField value={value.username} copied={copiedField === 'username'} onCopy={() => copyToClipboard(value.username, 'username')} />
          ) : (
            <input type="text" value={value.username} onChange={e => set('username', e.target.value)} className={`${inputClass} font-mono`} />
          )}
        </div>
        <div>
          <label className={labelClass}>Password <Required /></label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={value.password}
              onChange={e => set('password', e.target.value)}
              readOnly={isHosted}
              className={`${inputClass} ${isHosted ? 'pr-16 bg-container-grey dark:bg-container-grey-dark cursor-default' : 'pr-9'}`}
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              {isHosted && (
                <button
                  type="button"
                  onClick={() => copyToClipboard(value.password, 'password')}
                  className="text-icon-primary dark:text-icon-primary-dark"
                  aria-label="Copy password"
                >
                  {copiedField === 'password' ? <Check className="w-4 h-4" strokeWidth={1.3} /> : <Copy className="w-4 h-4" strokeWidth={1.3} />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowPassword(s => !s)}
                className="text-icon-primary dark:text-icon-primary-dark"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" strokeWidth={1.3} /> : <Eye className="w-4 h-4" strokeWidth={1.3} />}
              </button>
            </div>
          </div>
          {isHosted && hostedAvailable && (
            <button
              type="button"
              onClick={() => void regenerateHostedPassword()}
              disabled={regeneratingPassword}
              className="mt-1.5 text-body-xs font-medium font-inter text-brand-primary dark:text-brand-primary-dark hover:underline disabled:opacity-50 disabled:no-underline flex items-center gap-1"
            >
              {regeneratingPassword ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.3} />}
              Regenerate password
            </button>
          )}
        </div>
      </div>

      {isHosted && (
        <div>
          <label className={labelClass}>SSH public key (optional)</label>
          <textarea
            value={value.sshPublicKey ?? ''}
            onChange={e => set('sshPublicKey', e.target.value || undefined)}
            placeholder="ssh-ed25519 AAAA… client@example"
            rows={2}
            className={`${inputClass} font-mono`}
          />
        </div>
      )}

      {isHosted && value.username && value.host && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-container-grey dark:bg-container-grey-dark">
          <span className="text-body-xs font-mono text-text-primary dark:text-text-primary-dark truncate flex-1">
            {`sftp://${value.username}@${value.host}/${uploadedFilePath.replace(/^\/+/, '')}`}
          </span>
          <button
            type="button"
            onClick={() => copyToClipboard(`sftp://${value.username}@${value.host}/${uploadedFilePath.replace(/^\/+/, '')}`, 'summary')}
            className="text-icon-primary dark:text-icon-primary-dark flex-shrink-0"
            aria-label="Copy connection string"
          >
            {copiedField === 'summary' ? <Check className="w-4 h-4" strokeWidth={1.3} /> : <Copy className="w-4 h-4" strokeWidth={1.3} />}
          </button>
        </div>
      )}

      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={testConnection}
          disabled={testing || !value.host.trim() || !value.username.trim() || !value.password || !value.filePath.trim()}
          className="text-body-sm font-medium font-inter text-brand-primary dark:text-brand-primary-dark hover:underline disabled:opacity-50 disabled:no-underline flex items-center gap-1.5"
        >
          {testing && <Loader2 className="w-4 h-4 animate-spin" />}
          Test connection
        </button>
        {testResult && (
          <span className={`flex items-start gap-1.5 text-body-sm font-inter ${testResult.ok ? 'text-brand-success dark:text-brand-success-dark' : 'text-brand-error dark:text-brand-error-dark'}`}>
            {testResult.ok
              ? <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" strokeWidth={1.3} />
              : <XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" strokeWidth={1.3} />}
            {testResult.message}
          </span>
        )}
      </div>
    </div>
  );
};

export default FileDestinationForm;
