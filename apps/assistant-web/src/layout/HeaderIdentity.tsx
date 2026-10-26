import { Select } from "antd";

import { type Profile, profileConfig } from "../config/identity.js";

export function HeaderIdentity({
  externalIdentity,
  identityDisplayName,
  profile,
  onProfileChange,
}: {
  externalIdentity: boolean;
  identityDisplayName: string | undefined;
  profile: Profile;
  onProfileChange: (profile: Profile) => void;
}) {
  if (externalIdentity) {
    return (
      <span className="assistant-web-header-user" title={identityDisplayName}>
        {identityDisplayName}
      </span>
    );
  }

  return (
    <label className="assistant-web-header-user assistant-web-header-user--select">
      <span>本地模拟身份</span>
      <Select
        aria-label="本地模拟身份"
        value={profile}
        onChange={onProfileChange}
        options={Object.entries(profileConfig).map(([value, config]) => ({
          value,
          label: config.label,
        }))}
      />
    </label>
  );
}
