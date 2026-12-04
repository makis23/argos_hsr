// apps/client/src/modules/dev-tools/feed-data-tool/components/UrlSourceForm.tsx

import React, { useState } from 'react';
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import env from '@/config/env';
import type { UrlFormValue, UrlInspectResult } from '@argos/types';



interface UrlSourceFormProps {
  initialValue?: UrlFormValue;
  /** Fires whenever validity changes — headers included on success so the
   *  wizard can feed the field-mapping step exactly like uploaded CSVs. */
  onValidated: (value: UrlFormValue | null, inspect: UrlInspectResult | null) => void;
}

const UrlSourceForm: React.FC<UrlSourceFormProps> = ({ initialValue, onValidated }) => {
  const [url, setUrl] = useState(initialValue?.url ?? '');
  const [requiresAuth, setRequiresAuth] = useState(!!initialValue?.urlUsername);
  const [username, setUsername] = useState(initialValue?.urlUsername ?? '');
  const [password, setPassword] = useState(initialValue?.urlPassword ?? '');
  const [checking, setChecking] = useState(false);
  const [inspect, setInspect] = useState<UrlInspectResult | null>(null);

  const validateUrl = async () => {
    if (!url.trim()) {
      setInspect(null);
      onValidated(null, null);
      return;
    }
    setChecking(true);
    try {
      const res = await fetch(`${env.API_URL}/api/dev-tools/feed-data-tool/url/inspect`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          username: requiresAuth ? username.trim() : undefined,
          password: requiresAuth ? password : undefined,
        }),
      });
      const json = await res.json();
      const result: UrlInspectResult = json.success ? json.data : { valid: false, error: json.error };
      setInspect(result);
      if (result.valid) {
        onValidated(
          {
            url: url.trim(),
            urlUsername: requiresAuth ? username.trim() || undefined : undefined,
            urlPassword: requiresAuth ? password || undefined : undefined,
          },
          result
        );
      } else {
        onValidated(null, result);
      }
    } catch (e) {
      const result: UrlInspectResult = { valid: false, error: 'Could not validate the URL.' };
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
      <div className="space-y-1.5">
        <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
          File URL
        </label>
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={validateUrl}
          placeholder="https://example.com/feed.csv"
          className={inputClasses}
        />

        {checking && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-caption dark:text-text-caption-dark">
            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.3} />
            Checking URL…
          </p>
        )}
        {!checking && inspect?.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-success dark:text-text-success-dark">
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.3} />
            URL is reachable — {inspect.headers?.length ?? 0} columns detected.
          </p>
        )}
        {!checking && inspect && !inspect.valid && (
          <p className="flex items-center gap-1.5 text-body-xs font-inter text-text-error dark:text-text-error-dark">
            <XCircle className="w-3.5 h-3.5" strokeWidth={1.3} />
            {inspect.error}
          </p>
        )}
      </div>

      <label className="flex items-center gap-2 text-body-sm font-inter text-text-primary dark:text-text-primary-dark cursor-pointer">
        <input
          type="checkbox"
          checked={requiresAuth}
          onChange={(e) => {
            setRequiresAuth(e.target.checked);
            if (!e.target.checked) {
              setUsername('');
              setPassword('');
            }
          }}
        />
        This URL requires a username and password
      </label>

      {requiresAuth && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-body-sm font-inter text-text-primary dark:text-text-primary-dark">
              Username
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onBlur={validateUrl}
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
              onBlur={validateUrl}
              className={inputClasses}
              autoComplete="off"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default UrlSourceForm;
