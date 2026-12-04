// apps/client/src/modules/dev-tools/feed-data-tool/components/SftpSourceForm.tsx

import React, { useState } from 'react';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import env from '@/config/env';
import type { SftpFormValue, SftpInspectResult } from '@argos/types';



interface SftpSourceFormProps {
  initialValue?: SftpFormValue;
  /** Fires whenever validity changes — headers included on success so the
   *  wizard can feed the field-mapping step exactly like uploaded CSVs. */
  onValidated: (value: SftpFormValue | null, inspect: SftpInspectResult | null) => void;
}

const SftpSourceForm: React.FC<SftpSourceFormProps> = ({ initialValue, onValidated }) => {
  const [host, setHost] = useState(initialValue?.sftpHost ?? '');
  const [port, setPort] = useState(String(initialValue?.sftpPort ?? 22));
  const [username, setUsername] = useState(initialValue?.sftpUser ?? '');
  const [path, setPath] = useState(initialValue?.sftpPath ?? '');
  const [password, setPassword] = useState(initialValue?.sftpPassword ?? '');
  const [checking, setChecking] = useState(false);
  const [inspect, setInspect] = useState<SftpInspectResult | null>(null);

  const validateSftp = async () => {
    if (!host.trim() || !username.trim() || !path.trim() || !password) {
      setInspect(null);
      onValidated(null, null);
      return;
    }
    setChecking(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/sftp/inspect`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: host.trim(),
          port: Number(port) || 22,
          username: username.trim(),
          path: path.trim(),
          password,
        }),
      });
      const json = await res.json();
      const result: SftpInspectResult = json.success ? json.data : { valid: false, error: json.error };
      setInspect(result);
      if (result.valid) {
        onValidated(
          {
            sftpHost: host.trim(),
            sftpPort: Number(port) || 22,
            sftpUser: username.trim(),
            sftpPath: path.trim(),
            sftpPassword: password,
          },
          result
        );
      } else {
        onValidated(null, result);
      }
    } catch (e) {
      const result: SftpInspectResult = { valid: false, error: 'Could not validate the SFTP connection.' };
      setInspect(result);
      onValidated(null, result);
    } finally {
      setChecking(false);
    }
  };

  const inputClasses = `w-full bg-container-white dark:bg-container-white-dark border border-border dark:border-border-dark
    rounded-md px-3 py-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark
    placeholder:text-text-inactive dark:placeholder:text-text-inactive-dark
    focus:outline-none focus:border-border-primary dark:focus:border-border-primary-dark`;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2 space-y-1.5">
          <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
            Host
          </label>
          <input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            onBlur={validateSftp}
            placeholder="sftp.example.com"
            className={inputClasses}
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
            Port
          </label>
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(e.target.value)}
            onBlur={validateSftp}
            placeholder="22"
            className={inputClasses}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
            Username
          </label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onBlur={validateSftp}
            className={inputClasses}
            autoComplete="off"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
            Password
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={validateSftp}
            className={inputClasses}
            autoComplete="off"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
          Remote file path
        </label>
        <input
          type="text"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onBlur={validateSftp}
          placeholder="/feeds/products.csv"
          className={inputClasses}
        />

        {checking && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.3} />
            Checking SFTP connection…
          </p>
        )}
        {!checking && inspect?.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-success dark:text-text-success-dark">
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.3} />
            SFTP file is reachable — {inspect.headers?.length ?? 0} columns detected.
          </p>
        )}
        {!checking && inspect && !inspect.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-error dark:text-text-error-dark">
            <XCircle className="w-3.5 h-3.5" strokeWidth={1.3} />
            {inspect.error}
          </p>
        )}
      </div>
    </div>
  );
};

export default SftpSourceForm;
