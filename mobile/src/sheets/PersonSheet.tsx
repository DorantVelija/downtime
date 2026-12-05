import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, type PersonProfile } from '../api';
import { emitDataChanged } from '../bus';
import { C } from '../theme';
import { Icon, Sheet, T, s } from '../ui';
import { TONE } from '../screens/People';

/** A person's profile: traits (learned or yours), what chats say, and what plans with them cost. */
export function PersonSheet({ personId, onClose }: { personId: number; onClose: () => void }) {
  const [p, setP] = useState<PersonProfile | null>(null);
  const load = () => api.personProfile(personId).then(setP).catch(() => undefined);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  async function toggle(trait: string, on: boolean) {
    await api.setTrait(personId, trait, on);
    await load();
    emitDataChanged();
  }

  if (!p)
    return (
      <Sheet title="" onClose={onClose}>
        <T muted>Loading…</T>
      </Sheet>
    );

  const box = [s.sunk, { flex: 1 }];
  return (
    <Sheet
      onClose={onClose}
      title={
        <View style={[s.row, { gap: 12 }]}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.card2, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: C.text, fontWeight: '700', fontSize: 17 }}>{p.display_name.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontSize: 19, fontWeight: '700' }} numberOfLines={1}>
              {p.display_name}
            </Text>
            <T small faint style={{ textTransform: 'capitalize' }}>
              {p.relationship}
            </T>
          </View>
        </View>
      }
    >
      <View style={[s.row, { gap: 8, alignItems: 'stretch' }]}>
        <View style={box}>
          <Text style={s.label}>2h meetup</Text>
          <Text style={{ color: p.effect.meetupCost < 0 ? C.emerald : C.text, fontSize: 19, fontWeight: '700' }}>
            {p.effect.meetupCost < 0 ? `+${-p.effect.meetupCost}` : `−${p.effect.meetupCost}`}%
          </Text>
          <Text style={{ fontSize: 11, color: p.effect.vsAverage === 0 ? C.faint : p.effect.vsAverage < 0 ? C.emerald : C.red }}>
            {p.effect.vsAverage === 0 ? 'same as average' : `${Math.abs(p.effect.vsAverage)}% ${p.effect.vsAverage > 0 ? 'heavier' : 'lighter'} than average`}
          </Text>
        </View>
        <View style={box}>
          <Text style={s.label}>Rated plans</Text>
          <Text style={{ color: C.text, fontSize: 19, fontWeight: '700' }}>{p.history.rated}</Text>
          <Text style={{ fontSize: 11, color: C.faint }}>
            {p.history.avgBatteryDelta === null ? 'none yet' : `${p.history.avgBatteryDelta > 0 ? '+' : ''}${p.history.avgBatteryDelta}% battery on average`}
          </Text>
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <View style={s.row}>
          <Text style={s.label}>Traits</Text>
          <T small faint style={{ marginLeft: 'auto' }}>
            tap to switch
          </T>
        </View>
        <View style={s.wrap}>
          {p.traits.all.map((t) => {
            const on = p.traits.effective.includes(t.id);
            const auto = p.traits.auto.find((a) => a.trait === t.id);
            const tone = TONE[t.tone];
            return (
              <Pressable
                key={t.id}
                onPress={() => toggle(t.id, !on)}
                style={[s.row, { gap: 4, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6, borderWidth: 1, borderColor: on ? 'transparent' : C.line, backgroundColor: on ? tone.bg : 'transparent' }]}
              >
                {auto && <Icon name="auto-awesome" size={12} color={on ? tone.fg : C.faint} />}
                <Text style={{ color: on ? tone.fg : C.faint, fontSize: 12.5 }}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {p.traits.auto.map((a) => (
          <T key={a.trait} small faint>
            <Text style={{ color: C.muted }}>{a.trait}</Text>: {a.why}
          </T>
        ))}
        {p.traits.effective.some((t) => p.traits.all.find((x) => x.id === t)?.buffer) && (
          <View style={[s.row, { gap: 5 }]}>
            <Icon name="spa" size={14} color={C.emerald} />
            <T small style={{ color: C.emerald }}>
              Recharge time is added after every plan with them.
            </T>
          </View>
        )}
      </View>

      {p.chat && (
        <View style={{ gap: 8 }}>
          <View style={[s.row, { gap: 5 }]}>
            <Icon name="chat" size={14} color={C.faint} />
            <Text style={s.label}>From your chats</Text>
          </View>
          <View style={[s.row, { gap: 8 }]}>
            {[
              ['Messages', String(p.chat.messages)],
              ['You start', `${p.chat.youStart}%`],
              ['They reply', p.chat.theirReplyMin === null ? '—' : p.chat.theirReplyMin < 60 ? `${p.chat.theirReplyMin}m` : `${Math.round(p.chat.theirReplyMin / 60)}h`],
            ].map(([k, v]) => (
              <View key={k} style={[s.sunk, { flex: 1, alignItems: 'center' }]}>
                <T small faint>
                  {k}
                </T>
                <T small bold>
                  {v}
                </T>
              </View>
            ))}
          </View>
          {(p.chat.tone.length > 0 || p.chat.yourReplySpeed) && (
            <T small muted>
              {[...p.chat.tone, p.chat.yourReplySpeed && `you reply ${p.chat.yourReplySpeed}`].filter(Boolean).join(' · ')}
            </T>
          )}
          {p.score?.personality_note && (
            <T small muted style={{ fontStyle: 'italic' }}>
              {p.score.personality_note}
            </T>
          )}
        </View>
      )}

      {p.upcoming.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={s.label}>Coming up</Text>
          {p.upcoming.map((e) => (
            <View key={e.id} style={[s.row, { justifyContent: 'space-between', gap: 8 }]}>
              <T small numberOfLines={1} style={{ flex: 1 }}>
                {e.title}
              </T>
              <T small faint>
                {new Date(e.start).toLocaleDateString([], { weekday: 'short', day: 'numeric' })}
              </T>
            </View>
          ))}
        </View>
      )}
    </Sheet>
  );
}
