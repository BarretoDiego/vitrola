import { memo, useCallback, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import type { Album, AlbumListType } from '../../../opensubsonic';
import { useAlbumPages } from '../../data/catalog';
import { useNav } from '../../nav';
import { AlbumCard, AlbumSkeletons, ErrorMessage, Header, Message, pagePadding, useGrid } from '../components';
import { usePalette } from '../primitives';
import { useAlbumHandlers } from './shared';

/** Virtualized grid of covers; the next page loads when the list nears its end. */
export const AlbumGrid = memo(function AlbumGrid({ type, header, showArtist = true }: { type: AlbumListType; header?: ReactNode; showArtist?: boolean }) {
  const theme = usePalette();
  const pages = useAlbumPages(type);
  const grid = useGrid();
  const { open, more } = useAlbumHandlers();
  const render = useCallback(({ item }: { item: Album }) => (
    <AlbumCard album={showArtist ? item : { ...item, artist: undefined }} width={grid.width} onPress={open} onLongPress={more} />
  ), [grid.width, more, open, showArtist]);
  return (
    <FlatList key={grid.columns} data={pages.items} numColumns={grid.columns} keyExtractor={album => album.id} renderItem={render}
      ListHeaderComponent={header ? <View>{header}</View> : undefined}
      contentContainerStyle={styles.content} columnWrapperStyle={{ gap: grid.gap, paddingHorizontal: pagePadding }}
      ItemSeparatorComponent={Gap}
      onEndReached={pages.loadMore} onEndReachedThreshold={1.2}
      initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} removeClippedSubviews
      refreshControl={<RefreshControl refreshing={false} onRefresh={pages.reload} tintColor={theme.accent} />}
      ListEmptyComponent={pages.loading
        ? <View style={{ paddingHorizontal: pagePadding }}><AlbumSkeletons width={grid.width} count={grid.columns * 2} /></View>
        : pages.error ? <ErrorMessage error={pages.error} retry={pages.reload} />
        : <Message icon="album" title="Nenhum álbum" detail="Os álbuns aparecem aqui depois que o servidor indexar a biblioteca." />}
      ListFooterComponent={pages.loading && pages.items.length ? <ActivityIndicator style={styles.footer} color={theme.accent} /> : <View style={styles.footer} />} />
  );
});

function Gap() {
  return <View style={{ height: 16 }} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 24 },
  footer: { height: 48, justifyContent: 'center' },
});

export function AlbumListScreen({ route }: { route: { type: AlbumListType; title: string } }) {
  const nav = useNav();
  return (
    <View style={styles.screen}>
      <Header onBack={nav.pop} title={route.title} />
      <AlbumGrid type={route.type} />
    </View>
  );
}
