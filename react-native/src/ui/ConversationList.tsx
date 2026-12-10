// SPDX-License-Identifier: MIT
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Conversation, MessengerClient } from '../core';
import { useTheme } from './theme';

/** The Messages tab: the customer's conversations, newest first, with the unread count of each. */
export function ConversationList({ client, onOpen, onNew }: { client: MessengerClient; onOpen: (conversationId: string) => void; onNew: () => void }): React.JSX.Element {
  const theme = useTheme();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setConversations(await client.conversations());
      setFailure(null);
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : 'Could not load your conversations.');
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <View style={[styles.fill, { backgroundColor: theme.background }]}>
      <Pressable accessibilityRole="button" onPress={onNew} style={[styles.new, { backgroundColor: theme.accent }]}>
        <Text style={styles.newText}>Send us a message</Text>
      </Pressable>
      {failure === null ? null : <Text style={{ color: theme.accent, paddingHorizontal: 16 }}>{failure}</Text>}
      <FlatList
        data={conversations}
        keyExtractor={(conversation) => conversation.id}
        ListEmptyComponent={<Text style={[styles.empty, { color: theme.mutedText }]}>No conversations yet.</Text>}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => onOpen(item.id)} style={[styles.row, { borderColor: theme.border }]}>
            <View style={styles.fill}>
              <Text style={{ color: theme.text, fontWeight: item.unread > 0 ? '700' : '400' }} numberOfLines={1}>
                {item.subject ?? item.last_message?.body ?? 'Conversation'}
              </Text>
              <Text style={{ color: theme.mutedText }} numberOfLines={1}>
                {item.agent?.name ?? 'Assistant'}
              </Text>
            </View>
            {item.unread > 0 ? (
              <View style={[styles.badge, { backgroundColor: theme.accent }]}>
                <Text style={styles.badgeText}>{item.unread}</Text>
              </View>
            ) : null}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  new: { margin: 16, padding: 14, borderRadius: 10, alignItems: 'center' },
  newText: { color: '#FFFFFF', fontWeight: '600' },
  empty: { textAlign: 'center', marginTop: 32 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, gap: 8 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
});
