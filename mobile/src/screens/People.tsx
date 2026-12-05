import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { api, type PeopleOverview } from '../api';
import { onDataChanged, openSheet } from '../bus';
import { C } from '../theme';
import { Card, Chip, Icon, Input, T, TabScreen, s, type IconName } from '../ui';

type Row = PeopleOverview['people'][number];

export const TRAIT_TONE: Record<string, 'bad' | 'good' | 'neutral'> = {
  stressful: 'bad',
  demanding: 'bad',
  draining: 'bad',
  distant: 'neutral',
  warm: 'good',
  energizing: 'good',
  calming: 'good',
};
export const TONE = {
  bad: { fg: C.red, bg: C.redBg },
  good: { fg: C.emerald, bg: C.emeraldBg },
  neutral: { fg: C.muted, bg: C.card2 },
};

const FILTERS: { id: string; label: string; icon: IconName; test: (r: Row) => boolean }[] = [
  { id: 'all', label: 'All', icon: 'group', test: () => true },
  { id: 'charge', label: 'Recharge you', icon: 'battery-charging-full', test: (r) => r.vsAverage <= -3 || r.traits.some((t) => TRAIT_TONE[t] === 'good') },
  { id: 'drain', label: 'Drain you', icon: 'battery-alert', test: (r) => r.vsAverage >= 3 || r.traits.some((t) => TRAIT_TONE[t] === 'bad') },
  { id: 'buffer', label: 'Get recharge time', icon: 'spa', test: (r) => r.needsBuffer },
  { id: 'chats', label: 'From chats', icon: 'chat', test: (r) => r.chatMessages > 0 },
];

function PersonRow({ r, last }: { r: Row; last: boolean }) {
  const lighter = r.vsAverage < 0;
  return (
    <Pressable
      onPress={() => openSheet({ kind: 'person', personId: r.id })}
      style={({ pressed }) => [s.row, { gap: 12, paddingHorizontal: 14, paddingVertical: 11 }, !last && { borderBottomWidth: 1, borderColor: C.line }, pressed && { backgroundColor: C.card2 }]}
    >
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: C.card2, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.muted, fontWeight: '700', fontSize: 15 }}>{r.display_name.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={[s.row, { gap: 5 }]}>
          <T bold numberOfLines={1} style={{ flexShrink: 1, fontSize: 14.5 }}>
            {r.display_name}
          </T>
          {r.needsBuffer && <Icon name="spa" size={14} color={C.emerald} />}
        </View>
        <View style={[s.row, { gap: 4, flexWrap: 'wrap' }]}>
          {r.traits.length === 0 ? (
            <T small faint>
              {r.chatMessages > 0 ? 'Not enough chat yet' : r.ratedPlans > 0 ? `${r.ratedPlans} rated plan${r.ratedPlans === 1 ? '' : 's'}` : 'No signals yet'}
            </T>
          ) : (
            r.traits.slice(0, 3).map((t) => {
              const tone = TONE[TRAIT_TONE[t] ?? 'neutral'];
              return (
                <View key={t} style={{ backgroundColor: tone.bg, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 }}>
                  <Text style={{ color: tone.fg, fontSize: 11, textTransform: 'capitalize' }}>{t}</Text>
                </View>
              );
            })
          )}
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: r.meetupCost < 0 ? C.emerald : C.text, fontWeight: '700', fontSize: 14, fontVariant: ['tabular-nums'] }}>
          {r.meetupCost < 0 ? `+${-r.meetupCost}` : `−${r.meetupCost}`}%
        </Text>
        <Text style={{ fontSize: 11, color: r.vsAverage === 0 ? C.faint : lighter ? C.emerald : C.red }}>
          {r.vsAverage === 0 ? 'average' : `${Math.abs(r.vsAverage)}% ${lighter ? 'lighter' : 'heavier'}`}
        </Text>
      </View>
    </Pressable>
  );
}

export function PeopleScreen({ onError }: { onError: (e: unknown) => void }) {
  const [data, setData] = useState<PeopleOverview | null>(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => api.peopleOverview().then(setData).catch(onError), [onError]);
  useEffect(() => {
    load();
    return onDataChanged(load);
  }, [load]);

  const rows = useMemo(() => {
    if (!data) return [];
    const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
    const q = query.trim().toLowerCase();
    const list = data.people.filter((r) => f.test(r) && (!q || r.display_name.toLowerCase().includes(q)));
    return filter === 'drain' || filter === 'buffer' ? [...list].sort((a, b) => b.vsAverage - a.vsAverage) : list;
  }, [data, filter, query]);

  return (
    <TabScreen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    >
      <View>
        <Text style={s.h1}>People</Text>
        {data && (
          <T small faint style={{ marginTop: 2 }}>
            A 2h meetup costs about {data.averageMeetup}% on average. Tap someone for their profile.
          </T>
        )}
      </View>

      {!data ? (
        <T muted>Loading…</T>
      ) : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}>
            {FILTERS.map((f) => (
              <Chip key={f.id} label={f.label} icon={f.icon} active={filter === f.id} count={data.people.filter(f.test).length} onPress={() => setFilter(f.id)} />
            ))}
            <View style={{ width: 24 }} />
          </ScrollView>

          {data.people.length > 8 && <Input value={query} onChangeText={setQuery} placeholder="Search" autoCorrect={false} />}

          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {rows.length === 0 ? (
              <T muted small style={{ padding: 24, textAlign: 'center' }}>
                {filter === 'chats' ? 'Open a 1:1 chat on WhatsApp Web with the extension on.' : 'Nobody here yet.'}
              </T>
            ) : (
              rows.map((r, i) => <PersonRow key={r.id} r={r} last={i === rows.length - 1} />)
            )}
          </Card>

          <View style={[s.row, { gap: 6, paddingHorizontal: 4 }]}>
            <Icon name="spa" size={13} color={C.emerald} />
            <T small faint>
              gets recharge time after plans together
            </T>
          </View>
        </>
      )}
    </TabScreen>
  );
}
