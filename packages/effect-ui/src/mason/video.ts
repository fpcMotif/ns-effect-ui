/**
 * Native `<video>` for `MasonHost`: a MasonKit block (sized by CSS like any
 * other box) that embeds AVPlayerViewController on iOS and VideoView on
 * Android, filling the element's box.
 *
 * `<source>` children are not rendered; the host passes them to the element
 * with {@link setVideoSources}.
 */
import { CSSType, ImageSource, knownFolders, Placeholder, type View as NSView } from '@nativescript/core';
import { Div } from '@triniwiz/nativescript-masonkit';
import type { ElementConstructor, MasonNode } from './elements.js';
import { makeAttrStore, type Extension } from './extension.js';

export interface VideoSource {
  readonly src: string;
  readonly type?: string | undefined;
}

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ogg: 'video/ogg',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
  m3u8: 'application/x-mpegurl',
};

/** The MIME type a URL's file extension implies, if known. */
export function guessVideoType(url: string): string | undefined {
  const path = url.split(/[?#]/)[0] ?? '';
  const dot = path.lastIndexOf('.');
  if (dot < 0 || dot < path.lastIndexOf('/')) return undefined;
  return EXTENSION_TYPES[path.slice(dot + 1).toLowerCase()];
}

/**
 * The URL to load, as HTML picks it: a non-empty `src` attribute wins;
 * otherwise the first `<source>` whose `type` (or, without one, whose file
 * extension) the platform can play. Sources of unknown type are tried.
 */
export function selectVideoSource(
  src: string | undefined,
  sources: ReadonlyArray<VideoSource>,
  canPlayType: (type: string) => boolean,
): string | undefined {
  if (src !== undefined && src.trim() !== '') return src.trim();
  for (const source of sources) {
    const url = source.src?.trim();
    if (!url) continue;
    const type = source.type?.trim() || guessVideoType(url);
    if (type === undefined || canPlayType(type)) return url;
  }
  return undefined;
}

/** Container types Android's MediaPlayer plays (codec parameters ignored). */
const ANDROID_TYPES: ReadonlySet<string> = new Set([
  'video/mp4',
  'video/x-m4v',
  'video/webm',
  'video/3gpp',
  'video/x-matroska',
  'application/x-mpegurl',
  'application/vnd.apple.mpegurl',
]);

export function androidCanPlayType(type: string): boolean {
  return ANDROID_TYPES.has((type.split(';')[0] ?? '').trim().toLowerCase());
}

/** HTML boolean attribute / property: present (any string, even `"false"`) or `true`. */
export const isBooleanAttributeOn = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== false;

export interface VideoElementView extends NSView {
  setSources(sources: ReadonlyArray<VideoSource>): void;
  play(): void;
  pause(): void;
}

/** Hands `<source>` children to an element created by {@link createVideoElementClass}. */
export function setVideoSources(view: NSView, sources: ReadonlyArray<VideoSource>): void {
  (view as Partial<VideoElementView>).setSources?.(sources);
}

const isApple = (): boolean => typeof __APPLE__ !== 'undefined' && __APPLE__;
const isAndroid = (): boolean => typeof __ANDROID__ !== 'undefined' && __ANDROID__;

/** A local path for app-relative (`~/`, relative) and absolute URLs; `undefined` for scheme URLs. */
function localPath(url: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return undefined;
  if (url.startsWith('/')) return url;
  const app = knownFolders.currentApp().path;
  return `${app}/${url.startsWith('~/') ? url.slice(2) : url}`;
}

function loadPoster(url: string): Promise<ImageSource | null> {
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    return comma < 0 ? Promise.resolve(null) : ImageSource.fromBase64(url.slice(comma + 1));
  }
  if (/^https?:/i.test(url)) return ImageSource.fromUrl(url);
  const path = localPath(url.replace(/^file:\/\//i, ''));
  if (path === undefined) return Promise.resolve(null);
  try {
    return Promise.resolve(ImageSource.fromFileSync(path));
  } catch {
    return Promise.resolve(null);
  }
}

// CoreMedia constant; the installed typings omit CoreMedia.
declare const kCMTimeZero: Parameters<AVPlayer['seekToTime']>[0];

// UIViewAutoresizing.FlexibleWidth | FlexibleHeight
const IOS_FLEXIBLE_SIZE = 2 | 16;
const IOS_CONTENT_MODE_ASPECT_FIT = 1;
const IOS_KVO_NEW = 1;
const IOS_TIME_CONTROL_PAUSED = 0;
const IOS_ITEM_READY = 1;
const IOS_ACTION_AT_END_PAUSE = 1;
const IOS_ACTION_AT_END_NONE = 2;

type KvoOwner = { _videoKvo(keyPath: string): void };

let KvoObserverClass: (new () => NSObject & { owner?: WeakRef<KvoOwner> | undefined }) | undefined;

function kvoObserverClass(): new () => NSObject & { owner?: WeakRef<KvoOwner> | undefined } {
  KvoObserverClass ??= (NSObject as unknown as {
    extend: (members: object) => new () => NSObject & { owner?: WeakRef<KvoOwner> | undefined };
  }).extend({
    observeValueForKeyPathOfObjectChangeContext(
      this: NSObject & { owner?: WeakRef<KvoOwner> | undefined },
      keyPath: string | null,
    ) {
      if (!keyPath) return;
      const ownerRef = this.owner;
      if (!ownerRef) return;
      if (NSThread.isMainThread) {
        ownerRef.deref()?._videoKvo(keyPath);
      } else {
        NSOperationQueue.mainQueue.addOperationWithBlock(() => {
          ownerRef.deref()?._videoKvo(keyPath);
        });
      }
    },
  });
  return KvoObserverClass;
}

type AndroidPlayOwner = { _videoAndroidPlayState(playing: boolean): void };

let AndroidVideoViewClass:
  | (new (context: android.content.Context) => android.widget.VideoView & { owner?: WeakRef<AndroidPlayOwner> | undefined })
  | undefined;

/** VideoView reporting start/pause from code and from MediaController alike. */
function androidVideoViewClass(): new (
  context: android.content.Context,
) => android.widget.VideoView & { owner?: WeakRef<AndroidPlayOwner> | undefined } {
  AndroidVideoViewClass ??= (android.widget.VideoView as unknown as {
    extend: (
      members: object,
    ) => new (context: android.content.Context) => android.widget.VideoView & { owner?: WeakRef<AndroidPlayOwner> | undefined };
  }).extend({
    start(this: android.widget.VideoView & { super: android.widget.VideoView; owner?: WeakRef<AndroidPlayOwner> | undefined }) {
      this.super.start();
      this.owner?.deref()?._videoAndroidPlayState(true);
    },
    pause(this: android.widget.VideoView & { super: android.widget.VideoView; owner?: WeakRef<AndroidPlayOwner> | undefined }) {
      this.super.pause();
      this.owner?.deref()?._videoAndroidPlayState(false);
    },
  });
  return AndroidVideoViewClass;
}

interface IOSVideo {
  readonly player: AVPlayer;
  readonly controller: AVPlayerViewController;
  readonly observer: NSObject & { owner?: WeakRef<KvoOwner> | undefined };
  readonly poster: UIImageView;
  item: AVPlayerItem | undefined;
  endToken: NSObjectProtocol | undefined;
  parent: UIViewController | undefined;
}

interface AndroidVideo {
  readonly host: Placeholder;
  readonly video: android.widget.VideoView & { owner?: WeakRef<AndroidPlayOwner> | undefined };
  controller: android.widget.MediaController | undefined;
  mediaPlayer: android.media.MediaPlayer | undefined;
}

interface VideoInternals {
  nativeViewProtected?: unknown;
  initNativeView(): void;
  disposeNativeView(): void;
  onLoaded(): void;
  onUnloaded(): void;
  addChild?(child: NSView): void;
}

let VideoElementClass: ElementConstructor | undefined;

/**
 * `@CSSType('video')` MasonKit block hosting a native player. Attribute
 * setters: `src`, `poster`, `controls`, `autoplay`, `muted`, `loop`,
 * `playsinline` (strings, `''` for present boolean attributes, `undefined`
 * when removed). Raises `play`, `pause`, `ended` and `loadedmetadata`.
 */
export function createVideoElementClass(): ElementConstructor {
  if (VideoElementClass) return VideoElementClass;

  const Base = Div as unknown as new () => NSView & VideoInternals;

  class MasonVideoElement extends Base implements KvoOwner, AndroidPlayOwner {
    _videoSrc: string | undefined;
    _videoSources: ReadonlyArray<VideoSource> = [];
    _videoPoster: string | undefined;
    _videoControls = false;
    _videoAutoplay = false;
    _videoMuted = false;
    _videoLoop = false;
    _videoPlaysInline = false;
    _videoLoadedUrl: string | undefined;
    _videoPlaying = false;
    _videoStarted = false;
    _videoIOS: IOSVideo | undefined;
    _videoAndroid: AndroidVideo | undefined;

    constructor() {
      super();
      if (isAndroid()) {
        try {
          this._videoCreateAndroidHost();
        } catch {
          // The element still renders as an empty box.
        }
      }
    }

    get src(): string {
      return this._videoSrc ?? '';
    }
    set src(value: string | null | undefined) {
      this._videoSrc = value ?? undefined;
      this._videoSyncSource();
    }

    get poster(): string {
      return this._videoPoster ?? '';
    }
    set poster(value: string | null | undefined) {
      const next = value?.trim() || undefined;
      if (next === this._videoPoster) return;
      this._videoPoster = next;
      this._videoSyncPoster();
    }

    get controls(): boolean {
      return this._videoControls;
    }
    set controls(value: unknown) {
      this._videoControls = isBooleanAttributeOn(value);
      this._videoSyncOptions();
    }

    get autoplay(): boolean {
      return this._videoAutoplay;
    }
    set autoplay(value: unknown) {
      this._videoAutoplay = isBooleanAttributeOn(value);
    }

    get muted(): boolean {
      return this._videoMuted;
    }
    set muted(value: unknown) {
      this._videoMuted = isBooleanAttributeOn(value);
      this._videoSyncOptions();
    }

    get loop(): boolean {
      return this._videoLoop;
    }
    set loop(value: unknown) {
      this._videoLoop = isBooleanAttributeOn(value);
      this._videoSyncOptions();
    }

    get playsinline(): boolean {
      return this._videoPlaysInline;
    }
    set playsinline(value: unknown) {
      this._videoPlaysInline = isBooleanAttributeOn(value);
    }

    get paused(): boolean {
      return !this._videoPlaying;
    }

    setSources(sources: ReadonlyArray<VideoSource>): void {
      this._videoSources = sources;
      this._videoSyncSource();
    }

    play(): void {
      try {
        if (this._videoIOS) this._videoIOS.player.play();
        else this._videoAndroid?.video.start();
      } catch {
        // No playable item yet.
      }
    }

    pause(): void {
      try {
        if (this._videoIOS) this._videoIOS.player.pause();
        else this._videoAndroid?.video.pause();
      } catch {
        // Nothing playing.
      }
    }

    _videoFire(eventName: string): void {
      this.notify({ eventName, object: this });
    }

    _videoUrl(): string | undefined {
      const canPlay = isApple()
        ? (type: string) => {
            try {
              return AVURLAsset.isPlayableExtendedMIMEType(type);
            } catch {
              return true;
            }
          }
        : androidCanPlayType;
      return selectVideoSource(this._videoSrc, this._videoSources, canPlay);
    }

    override initNativeView(): void {
      super.initNativeView();
      if (!isApple()) return;
      try {
        this._videoCreateIOS();
      } catch {
        // The element still renders as an empty box.
      }
      this._videoSyncOptions();
      this._videoSyncPoster();
      this._videoLoadedUrl = undefined;
      this._videoSyncSource();
    }

    override disposeNativeView(): void {
      try {
        if (this._videoIOS) this._videoDisposeIOS(this._videoIOS);
        if (this._videoAndroid) this._videoDisposeAndroid(this._videoAndroid);
      } catch {
        // Native objects already released.
      }
      this._videoIOS = undefined;
      this._videoAndroid = undefined;
      this._videoLoadedUrl = undefined;
      this._videoPlaying = false;
      super.disposeNativeView();
    }

    override onLoaded(): void {
      super.onLoaded();
      if (this._videoIOS) this._videoAttachControllerIOS(this._videoIOS);
    }

    override onUnloaded(): void {
      // A media element removed from the document pauses.
      this.pause();
      if (this._videoIOS) this._videoDetachControllerIOS(this._videoIOS);
      super.onUnloaded();
    }

    _videoSyncSource(): void {
      if (!this._videoIOS && !this._videoAndroid) return;
      const url = this._videoUrl();
      if (url === this._videoLoadedUrl) return;
      this._videoLoadedUrl = url;
      this._videoStarted = false;
      try {
        if (this._videoIOS) this._videoLoadIOS(this._videoIOS, url);
        else if (this._videoAndroid) this._videoLoadAndroid(this._videoAndroid, url);
      } catch {
        // Unloadable URL: leave the player empty.
      }
      this._videoShowPoster(true);
    }

    _videoSyncOptions(): void {
      try {
        const ios = this._videoIOS;
        if (ios) {
          ios.controller.showsPlaybackControls = this._videoControls;
          ios.player.muted = this._videoMuted;
          ios.player.actionAtItemEnd = this._videoLoop ? IOS_ACTION_AT_END_NONE : IOS_ACTION_AT_END_PAUSE;
        }
        const droid = this._videoAndroid;
        if (droid) {
          this._videoSyncAndroidController(droid);
          droid.mediaPlayer?.setLooping(this._videoLoop);
          const volume = this._videoMuted ? 0 : 1;
          droid.mediaPlayer?.setVolume(volume, volume);
        }
      } catch {
        // Player not ready for this option yet; applied again on load.
      }
    }

    _videoSyncPoster(): void {
      const url = this._videoPoster;
      if (!this._videoIOS && !this._videoAndroid) return;
      if (url === undefined) {
        this._videoSetPosterImage(null);
        return;
      }
      loadPoster(url)
        .then((image) => {
          if (this._videoPoster === url) this._videoSetPosterImage(image);
        })
        .catch(() => {
          if (this._videoPoster === url) this._videoSetPosterImage(null);
        });
    }

    _videoSetPosterImage(image: ImageSource | null): void {
      try {
        if (this._videoIOS) {
          this._videoIOS.poster.image = (image?.ios as UIImage | undefined) ?? (null as unknown as UIImage);
        } else if (this._videoAndroid) {
          const bitmap = image?.android as android.graphics.Bitmap | undefined;
          const video = this._videoAndroid.video;
          video.setBackground(
            bitmap && !this._videoStarted
              ? new android.graphics.drawable.BitmapDrawable(video.getResources(), bitmap)
              : (null as unknown as android.graphics.drawable.Drawable),
          );
        }
      } catch {
        // Poster is decorative.
      }
    }

    /** The poster shows until playback first starts, as in HTML. */
    _videoShowPoster(show: boolean): void {
      try {
        if (this._videoIOS) this._videoIOS.poster.hidden = !show;
        else if (this._videoAndroid && !show) {
          this._videoAndroid.video.setBackground(null as unknown as android.graphics.drawable.Drawable);
        } else if (this._videoAndroid && show) {
          this._videoSyncPoster();
        }
      } catch {
        // Poster is decorative.
      }
    }

    _videoPlayState(playing: boolean): void {
      if (playing === this._videoPlaying) return;
      this._videoPlaying = playing;
      if (playing && !this._videoStarted) {
        this._videoStarted = true;
        this._videoShowPoster(false);
      }
      this._videoFire(playing ? 'play' : 'pause');
    }

    _videoEnded(): void {
      if (this._videoLoop) {
        try {
          if (this._videoIOS) {
            this._videoIOS.player.seekToTime(kCMTimeZero);
            this._videoIOS.player.play();
          }
        } catch {
          // Looping is best-effort.
        }
        return;
      }
      this._videoPlayState(false);
      this._videoFire('ended');
    }

    /* iOS ------------------------------------------------------------------ */

    _videoCreateIOS(): void {
      const native = this.nativeViewProtected as UIView | undefined;
      if (!native || this._videoIOS) return;
      const player = AVPlayer.new();
      const controller = AVPlayerViewController.new();
      controller.player = player;
      controller.videoGravity = AVLayerVideoGravityResizeAspect;
      const view = controller.view;
      view.frame = native.bounds;
      view.autoresizingMask = IOS_FLEXIBLE_SIZE;
      // Letterboxing shows the element's own CSS background, as in a browser.
      view.backgroundColor = UIColor.clearColor;
      // MasonUIView doesn't autoresize subviews; this element has no Mason
      // children, so the player is the only subview it resizes.
      native.autoresizesSubviews = true;
      native.addSubview(view);

      const poster = UIImageView.alloc().initWithImage(null);
      poster.frame = controller.contentOverlayView?.bounds ?? native.bounds;
      poster.autoresizingMask = IOS_FLEXIBLE_SIZE;
      poster.contentMode = IOS_CONTENT_MODE_ASPECT_FIT;
      poster.userInteractionEnabled = false;
      controller.contentOverlayView?.addSubview(poster);

      const observer = new (kvoObserverClass())();
      observer.owner = new WeakRef<KvoOwner>(this);
      player.addObserverForKeyPathOptionsContext(observer, 'timeControlStatus', IOS_KVO_NEW, null);

      this._videoIOS = {
        player,
        controller,
        observer,
        poster,
        item: undefined,
        endToken: undefined,
        parent: undefined,
      };
      if (this.isLoaded) this._videoAttachControllerIOS(this._videoIOS);
    }

    _videoAttachControllerIOS(ios: IOSVideo): void {
      if (ios.parent) return;
      let responder: UIResponder | null = (this.nativeViewProtected as UIView | undefined)?.nextResponder ?? null;
      while (responder && !(responder instanceof UIViewController)) responder = responder.nextResponder;
      if (!responder) return;
      const parent = responder as UIViewController;
      try {
        parent.addChildViewController(ios.controller);
        ios.controller.didMoveToParentViewController(parent);
        ios.parent = parent;
      } catch {
        // Playback works without containment; only fullscreen transitions need it.
      }
    }

    _videoDetachControllerIOS(ios: IOSVideo): void {
      if (!ios.parent) return;
      try {
        ios.controller.willMoveToParentViewController(null);
        ios.controller.removeFromParentViewController();
      } catch {
        // Already detached.
      }
      ios.parent = undefined;
    }

    _videoReleaseItemIOS(ios: IOSVideo): void {
      if (ios.item) {
        try {
          ios.item.removeObserverForKeyPath(ios.observer, 'status');
        } catch {
          // Observer was not registered.
        }
      }
      if (ios.endToken) NSNotificationCenter.defaultCenter.removeObserver(ios.endToken);
      ios.item = undefined;
      ios.endToken = undefined;
    }

    _videoLoadIOS(ios: IOSVideo, url: string | undefined): void {
      this._videoReleaseItemIOS(ios);
      ios.player.pause();
      if (url === undefined) {
        ios.player.replaceCurrentItemWithPlayerItem(null);
        return;
      }
      const path = localPath(url.replace(/^file:\/\//i, ''));
      const nsUrl = path === undefined ? NSURL.URLWithString(url) : NSURL.fileURLWithPath(path);
      if (!nsUrl) {
        ios.player.replaceCurrentItemWithPlayerItem(null);
        return;
      }
      const item = AVPlayerItem.playerItemWithURL(nsUrl);
      item.addObserverForKeyPathOptionsContext(ios.observer, 'status', IOS_KVO_NEW, null);
      const owner = new WeakRef(this);
      ios.endToken = NSNotificationCenter.defaultCenter.addObserverForNameObjectQueueUsingBlock(
        AVPlayerItemDidPlayToEndTimeNotification,
        item,
        NSOperationQueue.mainQueue,
        () => owner.deref()?._videoEnded(),
      );
      ios.item = item;
      ios.player.replaceCurrentItemWithPlayerItem(item);
      if (this._videoAutoplay) ios.player.play();
    }

    _videoKvo(keyPath: string): void {
      const ios = this._videoIOS;
      if (!ios) return;
      if (keyPath === 'timeControlStatus') {
        this._videoPlayState(ios.player.timeControlStatus !== IOS_TIME_CONTROL_PAUSED);
      } else if (keyPath === 'status' && ios.item?.status === IOS_ITEM_READY) {
        this._videoFire('loadedmetadata');
      }
    }

    _videoDisposeIOS(ios: IOSVideo): void {
      ios.player.pause();
      this._videoReleaseItemIOS(ios);
      try {
        ios.player.removeObserverForKeyPath(ios.observer, 'timeControlStatus');
      } catch {
        // Observer was not registered.
      }
      ios.observer.owner = undefined;
      this._videoDetachControllerIOS(ios);
      ios.controller.view.removeFromSuperview();
      ios.controller.player = null as unknown as AVPlayer;
      ios.player.replaceCurrentItemWithPlayerItem(null);
    }

    /* Android -------------------------------------------------------------- */

    /**
     * Mason lays a core view child out from its CSS (a "foreign" leaf), which
     * a raw android.view.View added natively would not get, so the VideoView
     * lives in a Placeholder child filling the box.
     */
    _videoCreateAndroidHost(): void {
      if (typeof this.addChild !== 'function') return;
      const host = new Placeholder();
      const owner = new WeakRef(this);
      host.on(Placeholder.creatingViewEvent, (args) => {
        const data = args as unknown as { view: unknown; context: android.content.Context };
        const self = owner.deref();
        if (!self) return;
        data.view = self._videoCreateAndroid(host, data.context);
      });
      const hostStyle = host.style as unknown as Record<string, unknown>;
      hostStyle['width'] = '100%';
      hostStyle['height'] = '100%';
      this.addChild(host);
    }

    _videoCreateAndroid(host: Placeholder, context: android.content.Context): android.widget.VideoView {
      const video = new (androidVideoViewClass())(context);
      video.owner = new WeakRef<AndroidPlayOwner>(this);
      const owner = new WeakRef(this);
      video.setOnPreparedListener(
        new android.media.MediaPlayer.OnPreparedListener({
          onPrepared(mp: android.media.MediaPlayer) {
            const self = owner.deref();
            if (!self?._videoAndroid) return;
            self._videoAndroid.mediaPlayer = mp;
            self._videoSyncOptions();
            self._videoFire('loadedmetadata');
            if (self._videoAutoplay) self._videoAndroid.video.start();
          },
        }),
      );
      video.setOnCompletionListener(
        new android.media.MediaPlayer.OnCompletionListener({
          onCompletion() {
            owner.deref()?._videoEnded();
          },
        }),
      );
      video.setOnErrorListener(
        new android.media.MediaPlayer.OnErrorListener({
          onError() {
            return true;
          },
        }),
      );
      this._videoAndroid = { host, video, controller: undefined, mediaPlayer: undefined };
      this._videoLoadedUrl = undefined;
      this._videoSyncOptions();
      this._videoSyncPoster();
      this._videoSyncSource();
      return video;
    }

    _videoSyncAndroidController(droid: AndroidVideo): void {
      if (this._videoControls && !droid.controller) {
        const controller = new android.widget.MediaController(droid.video.getContext());
        controller.setAnchorView(droid.video);
        droid.video.setMediaController(controller);
        droid.controller = controller;
      } else if (!this._videoControls && droid.controller) {
        droid.controller.hide();
        droid.video.setMediaController(null as unknown as android.widget.MediaController);
        droid.controller = undefined;
      }
    }

    _videoLoadAndroid(droid: AndroidVideo, url: string | undefined): void {
      droid.mediaPlayer = undefined;
      if (url === undefined) {
        droid.video.stopPlayback();
        return;
      }
      const path = localPath(url.replace(/^file:\/\//i, ''));
      const uri =
        path === undefined ? android.net.Uri.parse(url) : android.net.Uri.fromFile(new java.io.File(path));
      droid.video.setVideoURI(uri);
    }

    _videoAndroidPlayState(playing: boolean): void {
      this._videoPlayState(playing);
    }

    _videoDisposeAndroid(droid: AndroidVideo): void {
      droid.video.owner = undefined;
      droid.mediaPlayer = undefined;
      droid.video.setOnPreparedListener(null as unknown as android.media.MediaPlayer.OnPreparedListener);
      droid.video.setOnCompletionListener(null as unknown as android.media.MediaPlayer.OnCompletionListener);
      droid.video.setOnErrorListener(null as unknown as android.media.MediaPlayer.OnErrorListener);
      droid.controller?.hide();
      droid.video.setMediaController(null as unknown as android.widget.MediaController);
      droid.controller = undefined;
      droid.video.stopPlayback();
    }
  }

  CSSType('video')(MasonVideoElement);
  VideoElementClass = MasonVideoElement as unknown as ElementConstructor;
  return VideoElementClass;
}

/**
 * `<video>` for `MasonHost`. `<source>` children stay in the logical tree; the
 * element gets them at commit.
 */
export function videoExtension(): Extension {
  return {
    elements: () => ({ video: createVideoElementClass() }),
    make: (host) => {
      const attrs = makeAttrStore();
      const dirty = new Set<NSView>();
      const videos = new Set<NSView>();
      const isVideo = (node: MasonNode | undefined): node is NSView =>
        host.isElement(node) && host.tagOf(node) === 'video';
      const markVideo = (node: MasonNode): void => {
        if (isVideo(node)) {
          videos.add(node);
          dirty.add(node);
        }
        const parent = host.parentOf(node);
        if (isVideo(parent)) {
          videos.add(parent);
          dirty.add(parent);
        }
      };
      return {
        ownsChildren: (tag) => tag === 'video',
        created: (view, tag) => {
          if (tag === 'video') videos.add(view);
        },
        setAttr: (view, tag, name, value) => {
          if (tag !== 'source') return false;
          attrs.set(view, name, value);
          markVideo(view);
          return false;
        },
        inserted: markVideo,
        childrenChanged: (parent) => {
          if (isVideo(parent)) dirty.add(parent);
        },
        removed: (view) => {
          dirty.delete(view);
          if (videos.delete(view)) {
            (view as Partial<VideoElementView>).pause?.();
            (view as unknown as { disposeNativeView?: () => void }).disposeNativeView?.();
          }
        },
        commit: () => {
          for (const video of dirty) {
            const sources = host
              .childrenOf(video)
              .filter((c) => host.isElement(c) && host.tagOf(c) === 'source')
              .map((c) => {
                const a = attrs.get(c);
                return {
                  src: a['src'] ? host.resolveAssetUrl(a['src'], 'source', 'src') : '',
                  ...(a['type'] ? { type: a['type'] } : {}),
                };
              })
              .filter((source) => source.src !== '');
            setVideoSources(video, sources);
          }
          dirty.clear();
        },
        dispose: () => {
          dirty.clear();
          for (const video of videos) {
            (video as Partial<VideoElementView>).pause?.();
            (video as unknown as { disposeNativeView?: () => void }).disposeNativeView?.();
          }
          videos.clear();
        },
      };
    },
  };
}
