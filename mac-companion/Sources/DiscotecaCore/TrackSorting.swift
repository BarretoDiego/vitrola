import Foundation

public enum SongSortField: String, Codable, CaseIterable, Hashable, Sendable {
    case defaultOrder
    case title
    case artist
    case album
    case duration
    case starred
    case year
    case playCount
    case added
    case rating

    public var defaultDirection: SortDirection {
        switch self {
        case .defaultOrder, .title, .artist, .album:
            .ascending
        case .duration, .starred, .year, .playCount, .added, .rating:
            .descending
        }
    }

    public var label: String {
        switch self {
        case .defaultOrder: "Padrão"
        case .title: "Título"
        case .artist: "Artista"
        case .album: "Álbum"
        case .duration: "Duração"
        case .starred: "Curtidas"
        case .year: "Ano"
        case .playCount: "Reproduções"
        case .added: "Adicionado"
        case .rating: "Avaliação"
        }
    }
}

public enum SortDirection: String, Codable, CaseIterable, Hashable, Sendable {
    case ascending
    case descending

    public var toggled: SortDirection {
        self == .ascending ? .descending : .ascending
    }
}

public struct SongSort: Codable, Hashable, Sendable {
    public var field: SongSortField
    public var direction: SortDirection

    public static let `default` = SongSort(field: .defaultOrder, direction: .ascending)

    public init(field: SongSortField = .defaultOrder, direction: SortDirection? = nil) {
        self.field = field
        self.direction = direction ?? field.defaultDirection
    }

    public mutating func select(_ column: SongSortField) {
        if field == column {
            direction = direction.toggled
        } else {
            field = column
            direction = column.defaultDirection
        }
    }
}

public enum SongSorter {
    public static func sort(
        _ songs: [Song],
        by sort: SongSort,
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> [Song] {
        Self.sort(songs, by: sort.field, direction: sort.direction, isStarred: isStarred, rating: rating)
    }

    public static func sort(
        _ songs: [Song],
        by field: SongSortField,
        direction: SortDirection,
        isStarred: (Song) -> Bool = { $0.starred != nil },
        rating: (Song) -> Int = { $0.userRating ?? 0 }
    ) -> [Song] {
        guard songs.count > 1 else { return songs }
        if field == .defaultOrder {
            return direction == .ascending ? songs : Array(songs.reversed())
        }
        return songs.sorted { lhs, rhs in
            if let primary = comparePrimary(lhs, rhs, field: field, direction: direction, isStarred: isStarred, rating: rating) {
                return primary
            }
            return tieBreak(lhs, rhs, field: field)
        }
    }

    private static func comparePrimary(
        _ lhs: Song,
        _ rhs: Song,
        field: SongSortField,
        direction: SortDirection,
        isStarred: (Song) -> Bool,
        rating: (Song) -> Int
    ) -> Bool? {
        switch field {
        case .defaultOrder:
            return nil
        case .title:
            return compareStrings(nonEmpty(lhs.title), nonEmpty(rhs.title), direction: direction)
        case .artist:
            return compareStrings(nonEmpty(lhs.displayArtist ?? lhs.artist), nonEmpty(rhs.displayArtist ?? rhs.artist), direction: direction)
        case .album:
            return compareStrings(nonEmpty(lhs.album), nonEmpty(rhs.album), direction: direction)
        case .duration:
            return compareComparable(lhs.duration, rhs.duration, direction: direction)
        case .starred:
            let a = isStarred(lhs)
            let b = isStarred(rhs)
            guard a != b else { return nil }
            return direction == .descending ? (a && !b) : (!a && b)
        case .year:
            let a = lhs.year.flatMap { $0 > 0 ? $0 : nil }
            let b = rhs.year.flatMap { $0 > 0 ? $0 : nil }
            return compareComparable(a, b, direction: direction)
        case .playCount:
            return compareComparable(lhs.playCount, rhs.playCount, direction: direction)
        case .added:
            return compareStrings(nonEmpty(lhs.created), nonEmpty(rhs.created), direction: direction)
        case .rating:
            let a = rating(lhs)
            let b = rating(rhs)
            return compareComparable(a > 0 ? a : nil, b > 0 ? b : nil, direction: direction)
        }
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    private static func compareStrings(_ lhs: String?, _ rhs: String?, direction: SortDirection) -> Bool? {
        switch (lhs, rhs) {
        case (nil, nil): return nil
        case (_?, nil): return true
        case (nil, _?): return false
        case let (a?, b?):
            let order = a.localizedStandardCompare(b)
            guard order != .orderedSame else { return nil }
            return direction == .ascending ? order == .orderedAscending : order == .orderedDescending
        }
    }

    private static func compareComparable<T: Comparable>(_ lhs: T?, _ rhs: T?, direction: SortDirection) -> Bool? {
        switch (lhs, rhs) {
        case (nil, nil): return nil
        case (_?, nil): return true
        case (nil, _?): return false
        case let (a?, b?):
            guard a != b else { return nil }
            return direction == .ascending ? a < b : a > b
        }
    }

    private static func tieBreak(_ lhs: Song, _ rhs: Song, field: SongSortField) -> Bool {
        if field == .artist {
            if let byAlbum = compareStrings(nonEmpty(lhs.album), nonEmpty(rhs.album), direction: .ascending) {
                return byAlbum
            }
            if let byOrder = compareDiscTrack(lhs, rhs) { return byOrder }
        } else if field == .album {
            if let byOrder = compareDiscTrack(lhs, rhs) { return byOrder }
        }

        let titleOrder = lhs.title.localizedStandardCompare(rhs.title)
        if titleOrder != .orderedSame { return titleOrder == .orderedAscending }

        if let byArtist = compareStrings(nonEmpty(lhs.artist), nonEmpty(rhs.artist), direction: .ascending) {
            return byArtist
        }
        if let byAlbum = compareStrings(nonEmpty(lhs.album), nonEmpty(rhs.album), direction: .ascending) {
            return byAlbum
        }
        if let byOrder = compareDiscTrack(lhs, rhs) { return byOrder }
        return lhs.id < rhs.id
    }

    private static func compareDiscTrack(_ lhs: Song, _ rhs: Song) -> Bool? {
        let ld = lhs.discNumber ?? 1
        let rd = rhs.discNumber ?? 1
        if ld != rd { return ld < rd }
        let lt = lhs.track ?? Int.max
        let rt = rhs.track ?? Int.max
        if lt != rt { return lt < rt }
        return nil
    }
}
