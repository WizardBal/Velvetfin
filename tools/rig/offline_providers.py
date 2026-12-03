"""Configure actual native provider allow-lists for the owned offline fixture."""
from copy import deepcopy

# Actual available-provider APIs identify these local extractors. The fixture
# provider is explicitly enabled for real task tests; it serves only loopback.
LOCAL_IMAGES = {'Image Extractor', 'Embedded Image Extractor', 'Screen Grabber'}
FIXTURE_PROVIDER = 'Velvetfin Test Provider'
# All four pinned native MediaBrowser.Providers.dll get_Name methods return this
# literal for StudiosImageProvider; it is absent from AvailableOptions' media
# types. The old hand-written "Fanart" list did not disable this downloader.
STUDIO_PROVIDER = 'Artwork Repository'
BASE_CONTENT_TYPES = ('movies', 'tvshows', 'mixed', 'music', 'homevideos', 'boxsets')


def names(items):
    if not isinstance(items, list) or any(not isinstance(item, dict) or not isinstance(item.get('Name'), str) or not item['Name'].strip() for item in items):
        raise ValueError('Native provider descriptors have no complete names')
    values = [item['Name'] for item in items]
    if len(values) != len(set(values)):
        raise ValueError('Native provider descriptors contain duplicate names')
    return values


def plan(configuration, available, required_content_types=None):
    config = deepcopy(configuration)
    groups = available.get('ByContentType')
    required = BASE_CONTENT_TYPES if required_content_types is None else required_content_types
    if not isinstance(required, (list, tuple)) or any(not isinstance(kind, str) or not kind for kind in required) or len(set(required)) != len(required) or not set(BASE_CONTENT_TYPES) <= set(required):
        raise ValueError('Requested provider coverage must include every standard library kind')
    if not isinstance(groups, dict) or set(groups) != set(required):
        raise ValueError('All actual library-content provider descriptors are required')
    types = {}; remote = {STUDIO_PROVIDER}
    for group in groups.values():
        if not isinstance(group.get('TypeOptions'), list) or not group['TypeOptions']:
            raise ValueError('Native library content has no provider type descriptors')
        for descriptor in group['TypeOptions']:
            kind = descriptor.get('Type')
            if not isinstance(kind, str) or not kind:
                raise ValueError('Native provider type has no name')
            metadata = names(descriptor.get('MetadataFetchers'))
            images = names(descriptor.get('ImageFetchers'))
            similar = names(descriptor.get('SimilarItemProviders'))
            remote.update(metadata)
            remote.update(name for name in images if name not in LOCAL_IMAGES and name != FIXTURE_PROVIDER)
            enabled_images = [item['Name'] for item in descriptor['ImageFetchers'] if item['Name'] == FIXTURE_PROVIDER or item['Name'] in LOCAL_IMAGES and item.get('DefaultEnabled') is True]
            enabled_similar = [item['Name'] for item in descriptor['SimilarItemProviders'] if item['Name'] == 'Local Genre/Tag' and item.get('DefaultEnabled') is True]
            value = {'Type': kind, 'MetadataFetchers': [], 'MetadataFetcherOrder': [],
                     'ImageFetchers': enabled_images, 'ImageFetcherOrder': enabled_images,
                     'SimilarItemProviders': enabled_similar, 'SimilarItemProviderOrder': enabled_similar,
                     'ImageOptions': deepcopy(descriptor.get('DefaultImageOptions', []))}
            if kind in types and types[kind] != value:
                raise ValueError('Native content types disagree on provider defaults for ' + kind)
            types[kind] = value
    required_types = {'Movie', 'Series', 'Episode', 'MusicArtist', 'MusicAlbum', 'Audio', 'BoxSet', 'Video', 'Photo', 'MusicVideo'}
    if 'books' in required: required_types.update({'Book', 'AudioBook'})
    if not required_types <= set(types):
        raise ValueError('Native provider type coverage is incomplete')
    for kind in ['Studio', 'Person']:
        types.setdefault(kind, {'Type': kind, 'MetadataFetchers': [], 'MetadataFetcherOrder': [],
                                'ImageFetchers': [FIXTURE_PROVIDER], 'ImageFetcherOrder': [FIXTURE_PROVIDER],
                                'SimilarItemProviders': [], 'SimilarItemProviderOrder': [], 'ImageOptions': []})
    options = {item['ItemType']: deepcopy(item) for item in config.get('MetadataOptions', [])}
    for kind in set(options) | set(types):
        value = options.setdefault(kind, {'ItemType': kind})
        for field in ['DisabledMetadataFetchers', 'DisabledImageFetchers']:
            value[field] = sorted(set(value.get(field) or []) | remote)
    config['MetadataOptions'] = list(options.values())
    config['PluginRepositories'] = []
    return config, list(types.values()), {'remoteProviderNames': sorted(remote), 'localImageProviderNames': sorted(LOCAL_IMAGES), 'fixtureProvider': FIXTURE_PROVIDER,
                                         'disabledSubtitleFetchers': names(available.get('SubtitleFetchers')),
                                         'disabledLyricFetchers': names(available.get('LyricFetchers')),
                                         'disabledMediaSegmentProviders': names(available.get('MediaSegmentProviders'))}


def verify(config, virtual_folders, expected_types, remote_names, library_names):
    errors = []
    if config.get('PluginRepositories') != []:
        errors.append('Native plugin download repositories remain enabled')
    metadata = {item.get('ItemType'): item for item in config.get('MetadataOptions', [])}
    for kind in [item['Type'] for item in expected_types]:
        for field in ['DisabledMetadataFetchers', 'DisabledImageFetchers']:
            if not set(remote_names) <= set(metadata.get(kind, {}).get(field) or []):
                errors.append('Native global provider disable-list incomplete: ' + kind + '/' + field)
    expected = {item['Type']: item for item in expected_types}
    for name in library_names:
        matches = [folder for folder in virtual_folders if folder.get('Name') == name]
        if len(matches) != 1:
            errors.append('Native library readback is missing or ambiguous: ' + name)
            continue
        actual = {item['Type']: item for item in (matches[0].get('LibraryOptions') or {}).get('TypeOptions', [])}
        for kind, value in expected.items():
            for field in ['MetadataFetchers', 'ImageFetchers', 'SimilarItemProviders']:
                if actual.get(kind, {}).get(field) != value[field]:
                    errors.append('Native provider allow-list differs: ' + name + '/' + kind + '/' + field)
    return errors
