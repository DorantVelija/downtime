import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { api, deleteTellsText, type EventWithPrediction, type RatingEstimate } from '../api';
import { onDataChanged, openSheet } from '../bus';
import { C } from '../theme';
import { Button, Card, Icon, Label, T, TabScreen, s } from '../ui';

export function LogScreen({ onError }: { onError: (e: unknown) => void }) {
  const [past, setPast] = useState<EventWithPrediction[]>([]);
  const [pending, setPending] = useState<{ id: number; title: string; start?: string; estimate?: RatingEstimate | null }[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const to = new Date().toISOString();
      const [events, prompts] = await Promise.all([api.events(from, to), api.pendingPrompts()]);
      setPast(events);
      setPending(prompts);
    } catch (e) {
      onError(e);
    }
  }, [onError]);

  useEffect(() => {
    refresh();
    return onDataChanged(refresh);
  }, [refresh]);

  const statsByType = useMemo(() => {
    const byType = new Map<string, { count: number; totalCost: number }>();
    for (const e of past) {
      if (!e.rating) continue;
      const entry = byType.get(e.activity_type) ?? { count: 0, totalCost: 0 };
      entry.count += 1;
      entry.totalCost += -e.rating.batteryDelta;
      byType.set(e.activity_type, entry);
    }
    return [...byType.entries()].map(([type, v]) => ({ type, avgCost: v.totalCost / v.count, count: v.count })).sort((a, b) => b.avgCost - a.avgCost);
  }, [past]);

  const rated = past.filter((e) => e.rating).reverse();

  function skipAll() {
    Alert.alert(`Stop asking about all ${pending.length}?`, 'They stay in your history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Skip all',
        onPress: async () => {
          await api.dismissAllPrompts();
          refresh();
        },
      },
    ]);
  }

  function remove(e: EventWithPrediction) {
    Alert.alert(`Delete "${e.title}"?`, `This also removes it from Google Calendar if it’s synced there.${deleteTellsText(e) ? `\n\n${deleteTellsText(e)}` : ''}`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await api.deleteEvent(e.id);
          refresh();
        },
      },
    ]);
  }

  return (
    <TabScreen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await refresh();
        setRefreshing(false);
      }}
    >
      <Text style={s.h1}>Log</Text>

      {pending.length > 0 && (
        <View>
          <Label icon="rate-review" right={<Button small ghost label="Skip all" onPress={skipAll} style={{ borderWidth: 0 }} />} style={{ marginBottom: 6 }}>
            To rate · {pending.length}
          </Label>
          <View style={{ gap: 6 }}>
            {pending.map((p) => (
              <Card key={p.id} style={[s.row, { gap: 8, paddingVertical: 10 }]}>
                <View style={{ flex: 1 }}>
                  <T numberOfLines={1} style={{ fontSize: 14.5 }}>
                    {p.title}
                  </T>
                  {p.start && (
                    <T small faint>
                      {new Date(p.start).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
                    </T>
                  )}
                  {p.estimate && (
                    <T small muted>
                      {p.estimate.question}
                    </T>
                  )}
                </View>
                {p.estimate && (
                  <Button
                    small
                    primary
                    label="Yes"
                    onPress={async () => {
                      try {
                        await api.rateEvent(p.id, { stars: p.estimate!.stars, batteryDelta: p.estimate!.batteryDelta, inferred: true });
                        refresh();
                      } catch (e) {
                        onError(e);
                      }
                    }}
                  />
                )}
                <Button small primary={!p.estimate} label={p.estimate ? 'Not quite' : 'Rate'} onPress={() => openSheet({ kind: 'rating', eventId: p.id })} />
                <Button
                  small
                  label="Skip"
                  style={{ backgroundColor: 'transparent' }}
                  onPress={async () => {
                    await api.dismissPrompt(p.id);
                    refresh();
                  }}
                />
              </Card>
            ))}
          </View>
        </View>
      )}

      {statsByType.length > 0 && (
        <Card>
          <Label icon="bar-chart">By activity</Label>
          <View style={{ gap: 8 }}>
            {statsByType.map((st) => (
              <View key={st.type} style={[s.row, { gap: 8 }]}>
                <T small muted style={{ width: 80, textTransform: 'capitalize' }}>
                  {st.type}
                </T>
                <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: C.card2 }}>
                  <View style={{ height: 8, borderRadius: 4, width: `${Math.min(100, Math.abs(st.avgCost) * 2)}%`, backgroundColor: st.avgCost > 0 ? '#fbbf24' : '#4ade80' }} />
                </View>
                <T small muted style={{ width: 48, textAlign: 'right' }}>
                  {st.avgCost > 0 ? `−${st.avgCost.toFixed(0)}%` : `+${Math.abs(st.avgCost).toFixed(0)}%`}
                </T>
              </View>
            ))}
          </View>
        </Card>
      )}

      <View>
        <Label icon="history" style={{ marginBottom: 6 }}>
          Last 30 days
        </Label>
        {rated.length === 0 && <T muted small>Nothing rated yet.</T>}
        <View style={{ gap: 8 }}>
          {rated.map((e) => (
            <Pressable key={e.id} onLongPress={() => remove(e)} delayLongPress={400}>
              <Card style={{ padding: 12 }}>
                <View style={[s.row, { gap: 8 }]}>
                  <T bold numberOfLines={1} style={{ flex: 1, fontSize: 14.5 }}>
                    {e.title}
                  </T>
                  <View style={s.row}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Icon key={n} name={n <= e.rating!.stars ? 'star' : 'star-border'} size={14} color={n <= e.rating!.stars ? C.amber : C.faint} />
                    ))}
                  </View>
                </View>
                <View style={[s.row, { justifyContent: 'space-between', marginTop: 4 }]}>
                  <T small faint>
                    {new Date(e.start).toLocaleDateString()}
                  </T>
                  <Text style={{ fontSize: 12.5, color: e.rating!.batteryDelta < 0 ? C.amber : C.emerald }}>
                    {e.rating!.batteryDelta > 0 ? '+' : ''}
                    {e.rating!.batteryDelta}%
                  </Text>
                </View>
                {e.rating!.tags.length > 0 && (
                  <View style={[s.wrap, { marginTop: 8, gap: 4 }]}>
                    {e.rating!.tags.map((t) => (
                      <View key={t} style={{ backgroundColor: C.card2, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                        <Text style={{ color: C.muted, fontSize: 10.5 }}>{t}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </Card>
            </Pressable>
          ))}
        </View>
        {rated.length > 0 && (
          <T small faint style={{ textAlign: 'center', marginTop: 8 }}>
            Press and hold one to delete it.
          </T>
        )}
      </View>
    </TabScreen>
  );
}
