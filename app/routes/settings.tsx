import { useQuery } from "@tanstack/react-query";
import { CircleAlertIcon } from "lucide-react";
import { Navigate, useSearchParams } from "react-router";

import { AccessSettings } from "@/components/settings-access";
import { CategorySettings } from "@/components/settings-categories";
import { ConnectionsSettings } from "@/components/settings-connections";
import { SettingsFooter } from "@/components/settings-footer";
import { HevySettings } from "@/components/settings-hevy";
import { PreferencesSettings } from "@/components/settings-preferences";
import { SettingsShell, SettingsSection } from "@/components/settings-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { useSettingsAction } from "@/hooks/use-settings-action";
import { useSettingsDrafts } from "@/hooks/use-settings-drafts";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { LOGIN_ERRORS } from "@/lib/auth-errors";
import { hevyDraftToPayload } from "@/lib/hevy-draft";
import {
  getSettings,
  saveActivityTypes,
  saveHevySettings,
  savePreferences,
  type SettingsState,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import type { Route } from "./+types/settings";

export function meta(): Route.MetaDescriptors {
  return [
    { title: "Settings - ActivSync" },
    {
      name: "description",
      content: "Manage ActivSync connections, sync rules, and preferences.",
    },
  ];
}

export default function Settings() {
  const [searchParams] = useSearchParams();
  const settings = useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => getSettings(signal),
  });

  if (settings.isPending) {
    return (
      <SettingsShell
        development={false}
        title="Settings"
        description="Loading your connections and sync rules…"
      >
        <SettingsSection title="Loading">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Spinner /> Loading settings…
          </div>
        </SettingsSection>
      </SettingsShell>
    );
  }
  if (settings.isLoadingError) {
    return (
      <SettingsShell
        development={false}
        title="Settings"
        description="Manage your connections and sync rules."
      >
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Couldn’t load settings</AlertTitle>
          <AlertDescription>{settings.error.message}</AlertDescription>
        </Alert>
      </SettingsShell>
    );
  }
  if (!settings.data.setup.complete) {
    return <Navigate to="/setup" replace />;
  }
  return (
    <SettingsView
      state={settings.data}
      stravaError={searchParams.get("stravaError")}
      oidcError={searchParams.get("oidcError")}
    />
  );
}

export function SettingsView({
  state,
  stravaError,
  oidcError,
}: {
  state: SettingsState;
  stravaError?: string | null;
  oidcError?: string | null;
}) {
  const drafts = useSettingsDrafts(state);
  const savePreferencesAction = useSettingsAction(savePreferences);
  const saveActivityTypesAction = useSettingsAction(saveActivityTypes);
  const saveHevyAction = useSettingsAction(saveHevySettings);
  const saving =
    savePreferencesAction.isPending ||
    saveActivityTypesAction.isPending ||
    saveHevyAction.isPending;
  useUnsavedChanges({ dirty: drafts.dirty, saving });

  function handleSave() {
    if (drafts.preferencesDirty) {
      savePreferencesAction.mutate(drafts.preferencesDraft);
    }
    if (drafts.activityTypesDirty) {
      saveActivityTypesAction.mutate([...drafts.selectedTypes].sort());
    }
    if (drafts.hevyDirty) {
      saveHevyAction.mutate(hevyDraftToPayload(drafts.hevyDraft));
    }
  }

  return (
    <SettingsShell
      development={state.development}
      version={state.version}
      release={state.release}
      update={state.update}
      title="Settings"
      description="Manage connections, choose what publishes automatically, and adjust how each service syncs."
    >
      {stravaError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Strava connection failed</AlertTitle>
          <AlertDescription>{stravaError}</AlertDescription>
        </Alert>
      ) : null}
      {oidcError ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Linking single sign-on failed</AlertTitle>
          <AlertDescription>
            {LOGIN_ERRORS[oidcError] ?? "Linking failed. Try again."}
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-5">
        <ConnectionsSettings state={state} />
        <AccessSettings />
        <PreferencesSettings
          state={state}
          draft={drafts.preferencesDraft}
          onChange={drafts.setPreferencesDraft}
        />
        <CategorySettings
          state={state}
          selected={drafts.selectedTypes}
          onChange={drafts.setSelectedTypes}
          resetToken={drafts.discardToken}
        />
        <HevySettings
          state={state}
          draft={drafts.hevyDraft}
          onChange={drafts.setHevyDraft}
        />
        <SettingsFooter
          dirty={drafts.dirty}
          serverChangedUnderDraft={drafts.serverChangedUnderDraft}
          saving={saving}
          onDiscard={drafts.discard}
          onSave={handleSave}
        />
      </div>
    </SettingsShell>
  );
}
