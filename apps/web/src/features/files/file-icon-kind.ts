import type { FirstLightFileKind } from "@otterflo/ui/components/first-light-file-icon";

// Presentation only. The editor and preview use their own supported formats and media-type checks.
const words = (value: string) => value.split(/\s+/);

export const FILE_EXTENSIONS: Readonly<Record<FirstLightFileKind, readonly string[]>> = {
  md: words("md markdown mdx mdown mkd mkdn mkdown mdwn mdtxt mdtext rmd qmd"),
  text: words("txt text log nfo readme rst adoc asciidoc org textile diff patch"),
  document: words("docx doc docm dot dotx dotm rtf odt ott fodt pages gdoc wps wpt wpd abw zabw sxw stw hwp hwpx xps oxps tex latex bib typ"),
  pdf: words("pdf"),
  slides: words("pptx ppt pptm pps ppsx ppsm pot potx potm odp otp fodp key gslides sxi dps dpt"),
  ebook: words("epub mobi azw azw3 azw4 kfx prc fb2 fb2.zip lit lrf djvu djv ibooks cbz cbr cb7 cbt chm"),
  note: words("one onetoc2 onepkg note notes goodnotes enex jex"),
  form: words("form gform xdp fdf xfdf xsn"),
  csv: words("csv tsv tab psv dsv"),
  spreadsheet: words("xlsx xls xlsm xlsb xlt xltx xltm xlam ods ots fods numbers gsheet et ett sxc gnumeric dif slk wk1 wk3 wks"),
  database: words("sql ddl sqlite sqlite3 db db3 sqlite2 dbf mdb accdb odb duckdb mdf ldf psql dump rdb realm"),
  data: words("parquet avro orc arrow feather ndjson jsonl geojson topojson h5 hdf hdf5 nc mat npy npz rdata rda rds sav dta sas7bdat xpt pkl pickle dat bson msgpack cbor shp shx gpkg kml kmz gpx"),
  json: words("json jsonc json5 jsonld jsonp har map"),
  xml: words("xml xsl xslt xsd dtd rng wsdl rss atom opml xaml xul"),
  notebook: words("ipynb dib nb rnb zpln"),
  chart: words("drawio drawio.svg drawio.png vsd vsdx vsdm vss vssx vst vstx vdx gliffy lucid mmd mermaid puml plantuml gv graphml gexf twb twbx pbix pbit rdl"),
  image: words("png jpg jpeg webp avif heic heif jpe jfif jif jfi jxl jp2 j2k jpf jpx tif tiff bmp ico icns cur tga pcx ppm pgm pbm pnm xbm xpm qoi exr hdr dds jxr"),
  vector: words("svg svgz ai eps ps emf wmf cdr cmx sk1 gdraw"),
  design: words("design fig figjam excalidraw excalidraw.json sketch xd psd psb indd idml indt afdesign afphoto afpub affinity xcf kra ora procreate clip canvas pen ase aco brush brushset"),
  photo: words("dng raw cr2 cr3 crw nef nrw arw srf sr2 raf orf rw2 pef rwl srw x3f iiq 3fr fff mos mef xmp"),
  video: words("mp4 mov webm mkv avi m4v mpg mpeg mpe mpv m2v m2ts mxf vob ogv wmv asf flv f4v 3gp 3g2 rm rmvb divx h264 h265 hevc av1 y4m m3u8 prproj fcpxml"),
  audio: words("mp3 wav flac aac m4a m4b m4p m4r ogg oga opus weba aif aiff aifc alac caf wma ape amr au snd mid midi ac3 dts aacp mka ra dsf m3u pls cue aup aup3 als flp logicx"),
  subtitles: words("srt vtt webvtt sub sbv ssa ass ttml dfxp smi sami scc"),
  animation: words("gif apng lottie lottie.json tgs riv fla swf aep aet anim"),
  code: words(`c h cc cpp cxx c++ hpp hxx hh ipp inl m mm cs fs fsx fsi vb java kt kts scala groovy gradle clj cljs cljc edn
    go rs swift dart rb erb gemspec rake php php3 php4 php5 php7 phtml phps pl pm lua r jl ex exs erl hrl hs lhs ml mli elm
    pas d zig nim sol asm s nasm f f90 f95 cob lisp el scm rkt v vhdl sv proto graphql gql prisma wgsl glsl vert frag
    vue svelte astro jsp asp aspx razor cshtml hbs handlebars mustache twig ejs liquid pug jade haml njk tf gohtml ino`),
  javascript: words("js jsx mjs cjs es6 jsm coffee litcoffee"),
  typescript: words("ts tsx mts cts d.ts d.mts d.cts"),
  python: words("py pyw pyi pyx pxd pxi"),
  html: words("html htm xhtml xht shtml mht mhtml"),
  css: words("css scss sass less styl stylus pcss postcss"),
  terminal: words("sh bash zsh fish ksh csh tcsh command bat cmd ps1 psm1 psd1 vbs wsf applescript scpt awk sed"),
  config: words(`yaml yml toml ini cfg conf config env dotenv properties plist rc reg inf hcl tfvars service desktop editorconfig gitignore gitattributes gitmodules
    dockerignore dockerfile npmignore npmrc yarnrc nvmrc babelrc eslintrc prettierrc prettierignore stylelintrc code-workspace webmanifest xcconfig csproj fsproj vbproj sln`),
  archive: words(`zip 7z rar tar gz gzip bz bz2 bzip2 xz lz lz4 lzma lzo z zst zstd br tgz tbz tbz2 txz tlz tzst tar.gz tar.bz2 tar.xz tar.zst tar.lz4 tar.lz tar.lzma tar.br
    cab cpio arj ace lha lzh xap xar sit sitx zipx sz snappy`),
  package: words("pkg deb rpm apk aab ipa snap flatpak flatpakref appx appxbundle msix msixbundle msi msp jar war ear aar whl egg gem nupkg vsix xpi crx phar"),
  disk: words("iso dmg img vhd vhdx vmdk vdi qcow qcow2 ova ovf toast sparseimage sparsebundle udf nrg"),
  font: words("ttf ttc otf otc woff woff2 eot pfa pfb bdf fon fnt dfont"),
  model: words("glb gltf obj fbx blend 3ds 3dm dae stl ply usd usda usdc usdz abc ma mb c4d max skp x3d wrl vrm 3mf onnx safetensors gguf pt pth tflite"),
  cad: words("dwg dxf dwt dwf dwfx step stp igs iges sat x_t x_b sldprt sldasm slddrw ipt iam rvt rfa ifc ifczip fcstd scad f3d f3z prt"),
  app: words("exe app appimage com run bundle elf"),
  binary: words("bin dll so dylib lib a o class wasm pyc pyo pdb sys hex rom pak res"),
  email: words("eml msg emlx mbox mboxrd pst ost oft mime"),
  calendar: words("ics ical icalendar ifb vcs"),
  contact: words("vcf vcard contact abbu ldif"),
  link: words("url webloc lnk website inetloc torrent magnet gshortcut"),
  lock: words("lock lockb lck pem crt csr cer der p7b p7c p7m p7s p12 pfx pub asc sig gpg pgp enc age jks keystore kdb kdbx"),
  // The tree supplies the Otterflo role. A standalone task.md or project.md is just Markdown.
  task: [],
  project: [],
  file: [],
};

// Build these indexes once. Tree rows and tabs can then look up icons without scanning every type.
function index(groups: Partial<Record<FirstLightFileKind, readonly string[]>>) {
  const kinds = new Map<string, FirstLightFileKind>();
  for (const kind of Object.keys(groups) as FirstLightFileKind[]) {
    for (const key of groups[kind]!) kinds.set(key, kind);
  }
  return kinds;
}

const extensions = index(FILE_EXTENSIONS);

const filenames = index({
  text: words("readme license copying changes changelog authors contributors notice todo news"),
  config: words(`dockerfile containerfile procfile .editorconfig .gitignore .gitattributes .gitmodules .gitconfig .npmrc .npmignore
    .yarnrc .nvmrc .node-version .python-version .ruby-version .eslintrc .prettierrc .prettierignore .babelrc .stylelintrc .dockerignore .tool-versions`),
  terminal: words(".bashrc .bash_profile .bash_logout .profile .zshrc .zprofile .zshenv .kshrc"),
  code: words("makefile gnumakefile cmakelists.txt rakefile gemfile vagrantfile jenkinsfile"),
  lock: words("package-lock.json npm-shrinkwrap.json pnpm-lock.yaml id_rsa id_ed25519 id_ecdsa"),
});

const mediaTypes = index({
  md: words("text/markdown text/x-markdown text/mdx"),
  document: words(`application/msword application/rtf text/rtf application/vnd.openxmlformats-officedocument.wordprocessingml.document
    application/vnd.openxmlformats-officedocument.wordprocessingml.template application/vnd.ms-word.document.macroenabled.12
    application/vnd.oasis.opendocument.text application/vnd.apple.pages application/vnd.google-apps.document application/x-tex application/x-latex`),
  pdf: ["application/pdf", "application/x-pdf"],
  slides: words(`application/vnd.ms-powerpoint application/vnd.openxmlformats-officedocument.presentationml.presentation
    application/vnd.openxmlformats-officedocument.presentationml.slideshow application/vnd.ms-powerpoint.presentation.macroenabled.12
    application/vnd.oasis.opendocument.presentation application/vnd.apple.keynote application/vnd.google-apps.presentation`),
  ebook: words("application/epub+zip application/x-mobipocket-ebook application/vnd.amazon.ebook image/vnd.djvu"),
  note: ["application/onenote", "application/msonenote"],
  form: ["application/vnd.google-apps.form", "application/vnd.fdf", "application/vnd.adobe.xfdf"],
  csv: words("text/csv text/tab-separated-values text/tsv application/csv application/x-csv"),
  spreadsheet: words(`application/vnd.ms-excel application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
    application/vnd.openxmlformats-officedocument.spreadsheetml.template application/vnd.ms-excel.sheet.macroenabled.12
    application/vnd.ms-excel.sheet.binary.macroenabled.12 application/vnd.oasis.opendocument.spreadsheet application/vnd.apple.numbers
    application/vnd.google-apps.spreadsheet`),
  database: words("application/sql text/sql application/x-sqlite3 application/vnd.sqlite3 application/vnd.ms-access application/vnd.oasis.opendocument.database"),
  data: words("application/vnd.apache.parquet application/x-parquet application/x-ndjson application/geo+json application/jsonl application/vnd.apache.arrow.file"),
  json: ["application/json", "text/json"],
  xml: ["application/xml", "text/xml"],
  notebook: ["application/x-ipynb+json", "application/vnd.jupyter"],
  chart: ["application/vnd.visio", "application/vnd.ms-visio.drawing", "application/vnd.jgraph.mxfile"],
  vector: words("image/svg+xml image/svg application/postscript application/illustrator application/vnd.google-apps.drawing"),
  design: words("image/vnd.adobe.photoshop image/x-photoshop image/x-xcf application/x-sketch application/vnd.figma"),
  photo: words("image/x-adobe-dng image/x-canon-cr2 image/x-nikon-nef image/x-sony-arw image/x-raw"),
  video: ["application/vnd.apple.mpegurl", "application/x-mpegurl"],
  audio: ["application/ogg"],
  subtitles: ["text/vtt", "application/x-subrip", "application/ttml+xml"],
  animation: ["image/gif", "image/apng", "application/x-shockwave-flash", "application/vnd.lottie+zip"],
  code: words("text/x-c text/x-c++ text/x-csrc text/x-java-source text/x-java text/x-go text/x-rust text/x-ruby application/x-httpd-php application/graphql"),
  javascript: words("application/javascript text/javascript application/x-javascript text/jsx application/ecmascript text/ecmascript"),
  typescript: ["text/typescript", "application/typescript", "text/tsx"],
  python: ["text/x-python", "application/x-python-code", "text/x-python-script"],
  html: ["text/html", "application/xhtml+xml"],
  css: words("text/css text/scss text/x-scss text/less text/x-less text/x-sass"),
  terminal: words("text/x-shellscript application/x-shellscript application/x-sh application/x-csh application/x-bat"),
  config: words("application/yaml text/yaml application/x-yaml text/x-yaml application/toml text/toml application/manifest+json"),
  archive: words(`application/zip application/x-zip-compressed application/gzip application/x-gzip application/x-tar application/x-7z-compressed
    application/vnd.rar application/x-rar-compressed application/x-bzip2 application/x-xz application/zstd application/x-compress`),
  package: words("application/java-archive application/vnd.android.package-archive application/x-debian-package application/vnd.debian.binary-package application/x-rpm"),
  disk: ["application/x-iso9660-image", "application/x-apple-diskimage", "application/x-raw-disk-image"],
  font: words("application/font-woff application/font-woff2 application/x-font-ttf application/x-font-opentype application/vnd.ms-fontobject application/font-sfnt"),
  model: ["model/gltf+json", "model/gltf-binary"],
  cad: ["image/vnd.dwg", "image/vnd.dxf", "model/step", "model/iges"],
  app: ["application/x-msdownload", "application/x-executable", "application/vnd.microsoft.portable-executable"],
  binary: ["application/wasm", "application/java-vm", "application/x-sharedlib"],
  email: ["message/rfc822", "application/vnd.ms-outlook", "application/mbox"],
  calendar: ["text/calendar", "text/x-vcalendar", "application/ics", "application/calendar+xml", "application/calendar+json"],
  contact: ["text/vcard", "text/x-vcard", "application/vcard+xml", "application/vcard+json"],
  link: ["text/uri-list", "application/vnd.google-apps.shortcut", "application/x-bittorrent"],
  lock: words("application/pkix-cert application/x-pem-file application/pgp-encrypted application/pgp-signature application/pkcs7-mime application/x-pkcs12"),
});

function fromMediaType(type: string): FirstLightFileKind {
  if (!type.includes("/") || type.endsWith("/")) return "file";
  const exact = mediaTypes.get(type);
  if (exact) return exact;
  if (type.endsWith("+json")) return "json";
  if (type.endsWith("+xml")) return "xml";
  if (type.endsWith("+zip")) return "archive";
  switch (type.split("/", 1)[0]) {
    case "text": return "text";
    case "image": return "image";
    case "video": return "video";
    case "audio": return "audio";
    case "font": return "font";
    case "model": return "model";
    default: return "file";
  }
}

/** Names take priority over generic media types. No file content is read or executed. */
export function fileIconKind(name: string, mediaType?: string | null): FirstLightFileKind {
  const base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1).trim().toLowerCase();
  const type = mediaType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const named = filenames.get(base);
  if (named) return named;
  if (/^(?:\.env|dockerfile|containerfile)(?:\.|$)/.test(base)) return "config";

  const dot = base.lastIndexOf(".");
  if (dot > 0) {
    const suffix = base.slice(dot + 1);
    // MPEG transport streams share .ts and .mts with TypeScript.
    if ((suffix === "ts" || suffix === "mts") && type === "video/mp2t") return "video";
    const previousDot = base.lastIndexOf(".", dot - 1);
    if (previousDot >= 0) {
      const compound = extensions.get(base.slice(previousDot + 1));
      if (compound) return compound;
      // A wrapped archive keeps its archive icon, including encrypted and split volumes.
      if (/^(?:gpg|pgp|enc|age|\d{3})$/.test(suffix) && extensions.get(base.slice(previousDot + 1, dot)) === "archive") return "archive";
    }
    const kind = extensions.get(suffix);
    if (kind) return kind;
  }
  return fromMediaType(type);
}
