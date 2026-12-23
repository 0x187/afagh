package app

import (
	"context"

	"backend-go/internal/admin"
	"backend-go/internal/settings"
)

// settingsStoreAdapter adapts *settings.Store to the interface the admin
// package declares (avoids an import cycle between admin and settings).
type settingsStoreAdapter struct {
	store *settings.Store
}

func (a *settingsStoreAdapter) Get(ctx context.Context, key string) (string, error) {
	return a.store.Get(ctx, key)
}

func (a *settingsStoreAdapter) Save(ctx context.Context, key, value string) error {
	return a.store.Save(ctx, key, value)
}

func (a *settingsStoreAdapter) Delete(ctx context.Context, key string) error {
	return a.store.Delete(ctx, key)
}

func toAdminDef(d settings.Def) admin.SettingsDef {
	out := admin.SettingsDef{
		Key: d.Key, Env: d.Env, Group: d.Group, Label: d.Label, Type: d.Type,
		Default: d.Default, Help: d.Help, EnvOnly: d.EnvOnly, Hidden: d.Hidden,
	}
	for _, o := range d.Options {
		out.Options = append(out.Options, admin.SettingsOption{Value: o.Value, Label: o.Label})
	}
	return out
}

func (a *settingsStoreAdapter) AllDefs() []admin.SettingsDef {
	defs := a.store.AllDefs()
	out := make([]admin.SettingsDef, 0, len(defs))
	for _, d := range defs {
		out = append(out, toAdminDef(d))
	}
	return out
}

func (a *settingsStoreAdapter) ResolveAll(ctx context.Context) []admin.ResolvedSetting {
	resolved := a.store.ResolveAll(ctx)
	out := make([]admin.ResolvedSetting, 0, len(resolved))
	for _, r := range resolved {
		out = append(out, admin.ResolvedSetting{
			SettingsDef: toAdminDef(r.Def), Value: r.Value, Source: r.Source, HasEnv: r.HasEnv,
		})
	}
	return out
}

func (a *settingsStoreAdapter) SaveAudited(ctx context.Context, actorID int64, entries map[string]string) (int, error) {
	return a.store.SaveAudited(ctx, actorID, entries)
}

func (a *settingsStoreAdapter) Invalidate() {
	a.store.Invalidate()
}
