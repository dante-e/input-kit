/** Word lists that tell people from other capitalised words in running text. */

/**
 * Ordinary words, from the words used most in software manuals, then office words, brands and places.
 * Forms with an ending (`-s`, `-ed`, `-ing`) are left out when `isCommonWord` can derive them.
 */
const COMMON_WORDS = new Set(`
mon tue wed thu fri sat sun jan feb mar apr jun jul aug sep sept oct nov dec bye lamp bay jacket linen shirt trousers shoes sofa chair desk bottle cup plate spoon awards trophy handler kid kids toy toys outdoor indoor furniture boss fight quest raid dungeon player wool scarf hat gloves socks boots dress skirt sweater hoodie coat belt wallet bag backpack watch ring necklace
towel blanket pillow mattress rug curtain mirror candle vase basket bucket knife fork pan pot kettle toaster oven fridge freezer blender vacuum headphones speaker charger adapter drill hammer
helvetica neue arial verdana roboto tahoma courier garamond futura calibri cambria consolas monaco menlo inter
banana mango lemon lime cherry berry almond hazelnut walnut peanut chocolate vanilla cinnamon ginger garlic onion tomato potato carrot pepperoni margherita latte espresso cappuccino matcha
abandon abbreviated abbreviation ability able abnormal abort about above abruptly absence absent absolute abstract abstraction abu abundance abuse
acceleration accent accept acceptable acceptance access accessibility accessible accident accidental accommodate accompany accomplish accord accordance
account accountant accra accumulate accuracy accurate acer achieve acknowledge acquire acrobat acronym across act acted acting action activate active
activemq activity acts actual acura adapt adaptation add added adding addition additional additive address adds adelaide adequate adherence adidas
adjacent adjust adjustment admin administration administrative administrator adobe adopt adoption advance advantage adversely advertise advice
advisable advise advisory affect africa african after afternoon afterwards again against age agency agenda agent aggregate aggressive agnostic ago
agree agreement ahead aid aids aim aims air airbnb airbus aires airflow airport aka akamai alabama alarm alaska albeit alberta alert algorithm
algorithmic alias align alignment alive all allergy allocate allocation allocator allow allowable almost alone along alongside alpha alphabet
alphabetic alphabetical alphanumeric alpine already also alt alter alternate alternation alternative although altogether always amazon ambiguity
ambiguous ambulance amd amend america american amet amex among amongst amount ampersand amsterdam analogous analysed analysis analyst analytics analyze
ancestor ancestry anchor ancient and android anew angeles angle angry angular annotate annotation announce announcement annoying annual anon anonymous
another ansi ansible answer antarctica anticipated any anyone anything anyway anywhere apache apart apartment api apostrophe apparent appear appearance
append appium apple applicable applicant application applied apply appointment appreciate approach appropriate approval approve approximate
approximation april apropos apt arab arabia arbitrarily arbitrary arborist arch architect architecture archive arctic are area argentina argo argue
argument arise arithmetic arizona arkansas arm army around arrange array arrival arrive arrow art article artifact artificial asana ascending ascii
asia asian aside ask asked asking asks aspect assembler assembly assert assertion assess asset assign assignment assist assistance assistant associate
association associative assorted assume assumption ast asterisk asthma asus asymmetric asynchronous athens atlanta atlantic atlassian atom atomic
atomically attach attachment attack attempt attention attestation attorney attributable attribute auckland audi audio audit augment august aurora
austin australia australian austria austrian auth authenticate authentication authenticator author authoritative authority authorization authorize
authorship auto autoloading automated automates automatic automatically auxiliary availability available avenue average aviv avoid await aware away
awesome aws azure babel baby back background backlog backspace backtrack backup backward bad badge badly baghdad balance baltic bangalore bangkok
bangladesh banner bar barcelona barclays bare bars base bash basic basically basis batch bathroom battery baud beach bear because become bedroom beef
been beer before beforehand begin beginners beginning begun behalf behave behavior behind beijing being belgian belgium belief believe bell belong
below bench beneath beneficial beneficiary benefit benz berlin besides best bestellung bet beta better between beware beyond bidirectional big bigger
biggest bigquery bill bin binary bind bins birmingham bit bitbucket bits bitwise bizarre black blah blame blank bless blind blink bloated blob block
blog blood blow blue bluetooth bmw board bob body boeing bogota bogus bohemian bold bone bonjour bonus book bool boost boot bootstrap borrowed bosch
boston bot both bottle bottom boulevard bounce bound boundary box boy brace bracket brain branch brand brave brazil brazilian bread break breakage
breakdown breakfast brew bridge brief bright bring brisbane britain british broad broadcast broke broken bronze brotli brought brown browse brussels
bst bucket budapest budget buenos buffer bug buggy bugs buick build built bulgaria bulk bullet bump bun bunch bundle burden burger bursting bus
business busy but butter button buy buzz bypass cable cache cadillac cafe cairo calculate calculation calendar calgary california call callable came
camera camry can canada canadian cancel cancellation cancelled candidate cannot canonical canvas capability capable capacity cape capital capitalize
capped caps capture caracas card cardiology care careful caret cargo carolina carriage carried carry cart cascading case cashier casing cask cassandra
cast casual cat catalog catastrophic catch categorized category caught cause caution cautious caveat celery cell center centos central centre century
certain certificate certification certified certify cet chai chain chalk challenge chance change channel chapter char character charge chart chase chat
cheap cheat check checkout checksum cheers cheese chef chennai cherry chest chevrolet chicago chicken chief child children chile china chinese choice
choke chomp choose chop chopped chose chosen christmas chrome chromium chrysler chunk churn cipher circleci circular circumstances circumvent
circumvention cisco citibank citroen city civic claim clang clarifications clarify clarity clash class classic classical classification classified
clause clean cleanup clear clerk clever cli click clickhouse client clinic clobber clock clojure clone close closure cloud cloudflare cluster
cluttering coalesce cobol cockroach code coding coerce coercion coexist cofactors coffee cold collaborative collaborators collapse collating collation
collect collection collectively collector college collide collision colombia colon color colorado colorize cols column combination combine come
comfortable coming comma command commande comment commentary commercial commission commit committee committer common communicate communication
community compact companion company comparable comparator compare comparison compatibility compatible competing compilation compile complain complaint
complement complete completeness completion complex complexity compliance compliant complicated comply component compose composite composition compound
comprehensive compress compression compressor comprise compromise computation compute con concatenate concatenation concentrate concept concern concise
concrete concurrency concurrent cond condensed condition conditional conduct conference confident confidential configuration configure confirm
confirmation conflict confluence conform conformance conformant confuse confusion congratulations conjectured conjunction connect connecticut
connection connectivity consecutive consequence consequently conservative consider considerable considerably consideration consist consistency
consistent console constant constituent constitute constrain constraint construct construction constructive constructor construed consult consultant
consume consumption contact contain content contention context contextual contiguous continually continuation continue continuity continuous contract
contractor contradictory contrary contrast contribute contribution contributor control controller convenience convenient convention conventional
conversation conversion convert convey cooked cookie cool coordinator cope copenhagen copied copy copyright cordialement core corner corolla
corporation correct correction correctness correlate correspond corrupt corruption cos cost costco cotton couchbase could council count countermand
countermeasure counterpart country county couple coupon courier course court courteous courtesy cover coverage cpu craft crash crate create creation
creative creator credential credit crescent criteria critical criticality croak cross crude crypt cryptographic cryptography css cuba cumbersome
cumulative cups curious curl curly currency current curses cursor curve custom customarily customary cut cyan cyber cycle cypress czech daemon daily
dakota dallas damage danger dangerous dangling danish dark dash dashboard data database databricks datadog date day daylight days deactivate dead
deadlock deal dear death deb debian debit decade december decide decimal decision declaration declarative declare declined decode decomposed decompress
decompression decorated decoration decorator decrease decrement dedicated deduce deductible deduplication deemed deep default defeat defect defer
deferred define definitely definition deflate degenerate degradation degree delaware delay delegate delete deletion delhi deliberately delightfully
delimit deliver delivery dell delta deluxe demand demonstrate demonstration demos denial denied denmark deno denote dense denver deny department depend
dependence dependency dependent deploy deployment deposit deprecate deprecation depth der derivation derivative derive descend descendant descent
describe description descriptive deserve design designate designator desirable desire desjardins desktop despite destination destined destroy
destruction destructive destructor detach detail detect detectable detection determination determine deterministic detroit dev develop development
device dhabi dhaka dhcp dhl diabetes diagnose diagnosis diagnostic dialog diamond dictate dictionary did die died dies differ difference different
differential differentiate difficult difficulty digest digit digital digitalocean diligent dimensions dinner direct direction directive director
directory dirs dirty dis disable disadvantage disagree disallow disappear disassembly discard discipline disclaimer disclose disclosure disconnect
discontinued discord discount discourage discover discoverable discovery discrepancy discretion discuss discussion disk disney dispatch display
disregard distance distinct distinction distinguish distribute distribution district ditto div diverged diverse divide divisible division diwali django
dns doc docker docs doctor document documentation dodge does dog doha doing dollar dolor domain don donated done dose dot dots dotted double doubt down
downgrade downstream downtime downtown draft dramatically drastic draw drawback drawn drive driven drop dropbox dropping drupal dry dual dubai dublin
due dumb dummy dump dup duplicate duplication duration during dutch dying dynamic dynamically dynamo dynamodb each ear early earth ease easier easiest
easily east eastern easy echo eclipse ecosystem edge edinburgh edit edition editor edmonton effect effective efficiency efficient effort egypt eight
eighth either elaborate elapsed elastic elasticsearch elected election electric electricity element elevated elf eligible eliminate elixir ellipsis
elliptic else elsewhere emacs email embed ember emergency emirates emit emphasis emphasize employ employee empty emulate emulation emulator enable
encapsulated encapsulation enclose enclosure encode encounter encourage encrypt encryption end ended ending endorse ends energy enforce enforcement
engine england english enhance enhancement enjoy enough enrollment ensure entails enter enterprise entire entirety entity entrance entropy entry
enumerate enumeration envelope environ environment environmental envoy ephemeral epic epoch equal equality equivalence equivalent eradicate erase
erlang err erroneous error escalated escape eslint esoteric especially essence essential est establish establishment estimada estimado estimate
ethiopia europe european evaluate evaluation even event eventual ever every everyone everything everywhere evidence evolution evolved exact examine
example exceed excel excellent except exception exceptional excerpt excess excessive exchange exclamation exclude exclusion exclusive executable
execute execution executive executor exempt exemption exercise exhaust exhaustion exhaustive exhibit exist existence exit exotic expand expansion
expect expectation expedia expense expensive experience experiment experimental expert expiration expire expiry explain explanation explanatory
explicit exploit explore exponent exponential exponentiation export expose exposure express expression extend extensible extension extensive extent
extern external extra extract extraction extraneous extreme eye face facebook facilitate facilities facility facing fact factor factory factura fail
failure fair fairness faith fake fall fallback false familiar family fancy far fashion fast fat fatal fault faulty favor favorite fax feasible feat
feature february fed federal fedex fedora fee feed feedback feel female fetch fever few fewer fiat field fifo fifth figma figure file filebeat filing
fill film filter final finance financial find fine finer finger fingerprint finish finite finland finnish fips fire firefox firewall first fish fit
fitness fits five fix fixed fixes fixing flag flask flat flatten flavor flaw flexibility flexible flight flink float flock flood floor floppy florida
flourish flow fluentd flush fly focus fold folks follow font foo foobar fool footer footprint for forbid forbidden force forcibly ford forecast
foregoing foreground foreign forever forged forgery forget forgiving forgot forgotten fork form formal format formula formulae fort forth fortinet
fortnite fortran fortunately forum forward found foundation four fourth foy fraction fractional fracture fragile fragment fragmentation frame framework
france frau free freeze french frequency frequent fresh freshdesk freundlichen friday friend from front frozen frustrating frustration fudge fuel
fulfill full fully fun function functional functionality fund fundamental funny furnished further fusing future fuzzy gain game gamma gaps garage
garbage garbled gardens gas gate gateway gather gave gcp gecko geehrte gem gems gender general generalized generalizing generate generation generator
generic geneva geometry georgia german germany get gets getter getting ghana gid gift gigantic girl gist git github gitlab give given giving glance
glass global globs glue glyphs gmail gmt goal goes going golang gold golden gone good google gory got governance governed governing government gpu grab
grace graceful gracias grade gradually grafana grammar grand grandchild grant granularity graph graphical graphics grateful gray great greece greedily
greedy greek green greet grey groff group grove grow grown growth guarantee guard guess guest gui guidance guide guideline gunicorn guts gyp gzip habit
hack had hadoop hair half halifax halloween halt hampshire hand handbook handful handle handshake handy hanging hangs hanoi hanukkah happen happy hard
hardening hardware harm harmless harness has hash haskell hatch havana have haven having hawaii hdmi head headache headless health healthy heap heart
heartbeat heat heavily heavy height hell hello helm help helpdesk helpful helsinki hence her here hereafter hereby herein heroku herr hers hesitate
heuristic hex hibernate hidden hide hiding hierarchical hierarchy high highest highlight highway hilton him hint his histogram historic historical
history hit hits hoist hold hole holiday home honda hong honor hood hook hope hopefully hops horizontal hospital host hot hotel hotfix hour house
houston how however hsbc html http huawei hub hubspot huge human hundred hung hungarian hungary hunk hurry hyatt hybrid hyderabad hyphen hyphenation
hypothetical hyundai ibm iceland icon idaho idea ideal idempotent identical identification identifier identify identity idiom idle ids ignore ihre ikea
illegal illinois illustrate illustration illustrator image imagine immediate immune immutable impact imperative imperfect impersonate implement
implementation implications implicit imply import importance important impose impossible impractical improperly improve improvement inability
inaccessible inactive inactivity inadvertently inappropriate inbound incantation incident inclined include inclusion inclusive incoming incompatible
incomplete inconsistency inconsistent inconvenient incorporate incorrect increase incredibly increment incremental incur indeed indefinite indent
indentation independent index india indian indiana indicate indication indicator indices indirect indirection individual indonesia ineffective
inefficient inequality infeasible infection infer infinite infiniti infinity infix influence inform informal information informational informative
infrastructure infringe ing inherent inherit inheritance inhibit initial initialize initiate initiatives injection injury inner innermost input ins
insecure insensitive insensitivity insert insertion inside insight insignificant insist inspect inspection inspired instagram install installation
instance instantiate instead instruct instruction instrument insufficient insurance intact integer integral integrate integration integrity intel
intelligence intelligently intellij intend intensive intent intention intentional inter interac interact interaction interactive interceptor intercepts
interchange intercom interdependent interest interface interfere interior interleaved intermediate intermixed intern internal international internet
interpolate interpolation interpret interpretation interrupt intersect intersection interval intervening intervention into intrinsic introduce
introduction introductory intuitive invalid invalidate invented inventory inverse invert investigate investigation invisible invocation invoice invoke
involve involvement ios iowa ipsum iran iraq ireland irish iron irrecoverable irrelevant irrespective island iso isolate isolation israel issue ist
istanbul istio italian italy item iterate iteration iterative its itself jackson jaeger jail jakarta jamaica january japan japanese java javascript
jeep jenkins jersey jerusalem jest jetty jira job jobs johannesburg johnson join joomla jose json july jump june junior juniper junit junk just
justification justify kafka kansas karachi karma keep kentucky kenya kept kerberos kern kernel key keyboard keyed keying keys kia kibana kill kind
kingdom kit kitchen knew know knowledge known kolkata kong korea korean kotlin kubernetes kuwait kyiv kyoto label laboratory lack lagos lake lambda lan
land landlord lane language laptop laravel large las last lat late latency later latest latter launch law lawyer layer layout lazily lazy ldap lead
leaf leak leakage learn least leather leave led left leftmost leftover leg legacy legal legibility legitimate length lenient lenovo less let lets
letter level leverage lexical lexus liability liable liberal library license lie lies lieu life lifetime light lightweight lightyear like likelihood
likewise lima limit limitation line linear link linkable linkage linode lint linux lisbon list listen literal little live liverpool living load loan
lobby local locale localization localize locate location lock log logged logger logging logic logical login logistics logo logout logs logstash loki
london lone long look lookup loop loose lorem los lose losing loss lossless lost lot lots louisiana love low lower loyalty luck lucky lufthansa lunch
lyft lying mac machine machinery macos macro madame made madrid magento magic magical magnitude mail mailbox mailchimp mailgun main maine maintain
maintainable maintenance major majority make making malaysia male malformed malicious mall man manage management manchester mandate mandatory mangled
manifest manifestation manila manipulate manipulation manitoba manner manual many map maps march margin mariadb mark markdown market markup marriott
marvel maryland mask mass massachusetts master mastercard match material math mathematical matrices matrix matter mature maximal maximum may maybe
mazda mcdonalds mean meaningful meaningless meant meanwhile measure measurement mechanism media medication mediterranean medium meet melbourne member
membership memcached memory men mention menu merci mere merge mess message met meta method metric mexican mexico miami michigan micronaut microseconds
microsoft middle middleware midnight might migrate migration milestone million milliseconds mime mimic min mind mine minecraft minimal minimize minimum
ministry minnesota minor minus minute mirror mis miscellaneous misinterpreted misleading mismatch miss mississippi missouri misspelled mistake mistaken
mit mitigate mitigation mitsubishi mix mixed mixing mixture mnemonic mobile mocha mock mode model moderate modern moderna modifiable modification
modifier modify modular module modulo modulus moment monday money mongodb monitor monsieur montana month montreal moon more moreover morning morocco
mortal mortgage moscow most motion motivated motorola mount mountain mouse mouth move movement movie moving mozilla much multipart multiple
multiplication multiply multithreaded mumbai munge municipal museum music must mustang mutable mutated mutates mutating mutual myself mysql mysterious
nairobi naive name naming narrow nasty national native natural nature navigate navigation navy near nearby nearest neat nebraska necessarily necessary
necessity need needless negate negation negative negligible negotiate negotiation neighbor neither neo nest net netflix netherlands netlify netty
network neural nevada never nevertheless new newer newly news next nginx nice nicer nickname nig nigeria night nike nil nine nissan nobody node noise
nokia non nonce none nonexistent nonsense nonsensical nonstandard nonzero noon noop nor normal normalization normalize north northern norway norwegian
nose not notable notably notation note nothing notice noticeable notification notified notify noting notion nova november now nowadays nul null number
numerical numerous nurse nuxt nvidia oauth object objective obligations obscure observe obsolete obtain obvious occasionally occasions occupy occur
occurrence octet october odd off offending offer office official offline offset often ohio oil oklahoma okta old older omega omission omit onboarding
once oncology one onedrive ones ongoing online only ontario onto onwards opaque open openid opera operand operate operation operational operator
opinion opportunity opposed opposite ops opsgenie opt opted optimal optimization optimize option optional opts oracle orange order ordinal ordinarily
ordinary oregon organization organized oriented origin original originate orlando orphaned osaka oslo ostensibly other otherwise ottawa ought our ours
ourselves out outage outbound outcome outdated outer outermost outgoing outline outlook output outright outside outstanding over overall overdraft
overflow overhaul overhead overlaid overlap overlay overload overread override overrun overt overtime overview overwrite own owned owner ownership
owning owns pacific pack package packet pad padding pads page pager pagerduty pagination paid pain painful painted pair pakistan pam pane panel panic
paper par paradigm paragraph parallel param parameter paranoid parcel paren parent parentheses parenthesis parenthesized paris parity park parkway
parse part partial participants participate participation particular partition partner party pass passenger passive password past paste pat patch
patent path pathological patience patient pattern pause pax pay paying payment paypal payroll peak peculiar pediatrics pedido peer penalty pending
pennsylvania pension people pepper per percent percentage perfect perform performance performant perhaps period periodic periodically perl permanent
permissible permission permissive permit permitted permutation persist persistent person personal personalized perspective pertaining perth peru
peugeot pfizer pharmacy phase philadelphia philippines philips phoenix phone photo photoshop phrase physical physician pick picture piece pin ping pink
pinned pinning pinpoint pip pipe pipeline piping pitch pitfalls pizza place placeholder placement plain plan plane plastic platform platinum play
playwright please plenty plexer plug pluggable plumbing plural plus pod pods point pointless pokemon poland police policy polish poll polynomial pool
poor pop pops popular popularity populate population porcelain porsche port portability portable portably portal porters portion portland portugal
portuguese pos pose position positional positive possessive possibility possible possibly post postal postfix postgres postgresql postmaster postponed
potential pound power powerful powerpoint practical practice prague preamble precautionary precede precedence precise precision precompiled predecessor
predefined predicate predict predictable prediction prefer preferable preferably preference preferred prefix preflight preinstall preliminary premature
premium preparation prepare prerelease prerequisites prescription presence present presentation preserve preset president press pressure presumably
presumed presumes pretend prettier pretty prevent preversion preview previous price primality primarily primary prime primitive principal principle
print printable prior priority pristine prius privacy private privilege pro probability probably probe problem problematic procedure proceed process
processor procurement prod produce product production professor profile profit prog program programmatic programmer progress prohibit project
prometheus prominent promise promote prompt prone pronounced proof propagate propagation proper property proportional proposal proposed proposes
proprietary props prose protect protection proto protocol prototype prove proven provenance provide province provision proxy prune pseudo pst public
publication publicity publish publishable pull pulsar puma punct punctuation puppet puppeteer purchase pure purge purolator purple purpose push put
puts putting pycharm pytest python qatar quadratic qualcomm qualified qualifier qualify quality quantifier quantity quarantine quarkus quarter quebec
query question questionable queue quick quiesce quiet quirk quit quite quota quotation quote rabbitmq race rack radically radiology radix rails rain
raise rake ram ramadan ran rand random randomization randomized randomness range rank rapid rare rarer rate rather ratio rationale raw reach reachable
react read readability readable readily ready real reality realize reallocated realm rearranged rearranging reason reasonable reasonably rebase rebuild
rebuilt recall receipt receive recent reception recipe recipient reclaim recognition recognize recommend recommendation recompile reconcile reconnect
reconstruct record recover recoverable recovery recreate recruiting rectified recurse recursion recursive red redacted redefine redefinition redirect
redirection redis redistribute redistribution redo redshift reduce reduction redundancy redundant ref refer reference referent referral refined reflect
reflection reflog refresh refs refund refuse regard regardless regenerate region regional register registration registry regress regression regular
rehash reinstall reject rejection relate relation relational relationship relative relaxed relay release relentless relevance relevant reliability
reliable reliably reliance reload relocatable relocated relocation rely remain remainder remarks remediation remember reminder remote removable removal
remove rename renault render renegotiate renegotiation renew renewal reopen repack repair repeat repeatable repetition replace replacement replay
replica replicate replication reply report repository represent representable representation representative reproduce reproducible reproduction
republic request require requirement rerun res rescue research reseller resemble reservation reserve reset reside resident resistant resize resolution
resolve resort resource resp respect respective respond response responsibility responsible rest restart restaurant restore restrict restriction
restrictive result resultant resume resumption resupply retail retain retransmission retrieval retrieve retry return reuse rev reveal revenue reverse
reversible revert review revised revision revocation revoke reward rewind reworked rewrite rhapsody rhode rice rich rid right rightmost ring risk river
riyadh road robust role roll rollback rollup romania romanian rome room root rotate rotation rough round route routine row rows royal ruby rudimentary
ruff rule rum run runner running runs russia russian rust ryanair sacramento sad safari safe safeguard safer safety said saint sake salad salary sale
salesforce salt saludos same saml sample samsung san sandbox sane sanitize sanity santa santander santiago sap saskatchewan satisfied satisfy saturday
saudi save saving saw sax say saying says scala scalable scalar scale scan scanner scanning scenario scenes schedule schema scheme school science
scientific scissors scons scoop scope score scotia scotiabank scotland scottish scratch screen script scroll scrub sdk seamless search seat seattle sec
second secondary secret secs section sector secure security sed see seed seeing seek seem seemingly seen sees segment segmentation sehr seldom select
selection selective selector selenium self sell semantic semantically semaphore semicolon send sendgrid senior sense sensible sensibly sensitive
sensitivity sent sentence sentry seoul separate separation separator september sequence sequential serial serialization serialized serializer series
serious serve service session set sets settable setter setting setup seven seventh several severe severity señor señora sha shadow shall shallow
shanghai shape share shareable sharepoint sharp she shebang sheet shell shenzhen sheraton shift shim ship shipment shipped shipping shop shopify short
shorten shorthand should show shown shrink shuffle shut shutdown shutting sibling sick side sidebar sidekiq siemens sig sigil sigma sign signal
signature significance significant signify silence silent silicon silly silver similar similarity simple simplicity simplified simplify simplistic
simply simulate simultaneous sin since sincerely singapore single singleton singular sit site sits sitting situation six sixteen sixth size skein
skeleton skill skin skip skipping skoda sky skype slack slash slate slave sleep slice slight slot slovakia slow slurp small smart smoke smooth snap
snapshot sniffing snippet snoop snow snowflake sock socket soft software solar solaris sole solution solve some somebody someday somehow someone
something sometimes somewhat somewhere song sony soon sophisticated sorry sort sound soup source south southern space spain span spanish spanned
spanning spark sparse spawn speak spec special specialist specialized specific specifically specification specificity specifier specify speculative
speed spell spend spent spin spinnaker spirit spit splice split splitting splunk sponsorship spoofing spool spot spotify spread spring sprint spurious
sql sqlite square squarespace squeeze ssd ssh ssl stability stable stack staff stage stale staleness stamp stand standard standardized standout stanza
stapled star starbucks starred start stash state stateful stateless statement static statically station statistics stats status statuspage stay
stealing steals steel step stepping stick sticky still stock stockholm stone stop stopped stopping storage store storm story straight strange strategic
strategies strategy stream streamlined street strength strict strictness string strip stripe stripped stripping strong structural structure stub stuck
student studio study stuff style stylus sub subaru subclass subgroup subject sublicense submission submit subordinate subpattern subs subscribe
subscript subscription subsection subsequent subset substantial substitute substitution subsystem subtle subtly subtotal subtract subtraction subtype
succeed success successful successive successor such suddenly suffer suffice sufficient suffix sugar suggest suggestion suit suitable suitably suite
sum summarize summary sums sun sunday sup super superfluous superior supersede supervisor supplemental supplementary supplier supply support suppose
suppress suppression supreme sure surface surgeon surgery surprise surround survive susceptible suse suspect suspend suspicious suzuki svelte swallow
swap swapping sweden swedish swift swiss switch switzerland sydney symbol symbolic symbolically symfony symmetric symptom sync synchronize synchronous
synonym synonymous synopsis syntactic syntactically syntax synthesised synthesized synthetic sys system tab table tablet tabs tack tag tagged tags tail
tailor taint taiwan take taken taking talent talk tall tampa tampering tanzania tap tape taps tar target task taught tax tcp tea teach team technical
technician technique technology tedious tee tehran tekton tel telegram tell temp template temporarily temporary tempting ten tenant tend tennessee tens
term terminal terminate termination terminator terminology ternary terrace terraform terse tesla test texas text textual thailand than thank
thanksgiving that the their them theme themselves then theoretical theory therapy there thereafter thereby therefore therein thereof these they thin
thing think third this thorough those though thought thousand thread three threshold throttling through throughout throughput throw thrown thumb
thursday thus ticket tidy tie tied tier ties tighter tightly til tilde till time timer timing tiny tip tips title tls today together toggle token tokyo
told tolerated tolerates tomcat toml tomorrow too took tool toolkit top topic topology toronto total touch toward tower town toyota trace track trade
traditional traffic trail training transaction transfer transferred transferring transform transformation transient transit transition transitional
transitive translate translation translator transmission transmit transparency transparent transport trap trapped trash travel traversal traverse
travis treasury treat treatment tree trek trello trial trick tricky tried tries trigger trim trip triple trivial trouble true truly truncate truncation
trunk truss trust truth try trying tuesday tune tuning tunnel turkey turkish turn tutorial tweak twice twilio twitter two type typescript typical
typing typo uber ubuntu udp uganda ugly ukraine ukrainian ultimate ultra unable unaffected unaltered unambiguous unapproved unary unassigned
unauthorized unavailable unaware unbound unbreakable unbuffered uncaught unchanged unclean unclear uncommitted uncommon uncompressed undeclared
undefined undeliverable under undergo underline underlying underneath underscore understand understood undertow undesirable undo undocumented undone
unescaped unexpected unexportable unfilled unfinished unfortunate unhelpful unhoisted unicode unicorn unified uniform uninstalled unintended
unintuitive union unique unit universal university unix unknown unlawful unless unlicensed unlike unlimited unlink unload unlock unmaintained unmanaged
unmatched unmerged unmodified unmount unnamed unnecessarily unnecessary unneeded unofficial unpack unpaired unpredictable unprivileged unpublished
unqualified unquoted unreachable unread unreadable unreasonably unrecognized unreferenced unrelated unreleased unreliable unremedied unreported
unrequested unresolved unresponsive unsafe unseeded unset unsetting unsigned unsorted unspecified unstable unstar unsuccessful unsuitable unsupported
unsure unterminated untested untie until untouched untracked untranslated untrusted unusable unused unusual unwanted unwilling unwinding unwise unwrap
unwrapped upcoming update upgrade upload upon upper ups upstream upwards urgent uri url urlencoded urn usability usable usage usb use used useful
usefulness useless user uses using usps usual utah utc utf util utility utilization utilize uvicorn vacation vaccine vagrant vague valid validate
validation validator validity valuable value van vancouver variability variable variant variation varied varies variety various vars vary vast vector
vegas vendor venezuela verb verbatim verbose verbosity vercel verifiable verification verify vermont version versus vertical very via vibrant vice
video vienna vietnam view viewable vim violate violation virginia virtual virtue visa visibility visible visio visit visitor visual vite void volatile
volkswagen volume voluntarily volunteer volvo voted votes voting votre voucher vpn vue vulnerability vulnerable wait wales walk wall walmart wan want
ward warehouse warm warn warranty wars warsaw was washington waste watch watchdog water way ways weak wealth weather web webkit webpack webstorm
wednesday week weekday weight weird welcome well wellington welsh went were west western wet what whatever whatsapp whatsoever wheel when whence
whenever where whereas whereby wherein wherever whether which whichever while whilst white who whoever whole wholesale wholly whom whose why wide wider
widespread width wifi wiggle wild will win wind window wine winnipeg wins wire wireless wisconsin wise wish with withdrawal within without wix woman
women won woocommerce wood wooden word wordpress work workload world worry worse worst worth would wrap wrapped wrapper wrapping writable write
writeable written wrong wrote wyoming xcode xiaomi xml yaml yarn year yellow yes yesterday yet yield york you your yourself zealand zendesk zero zip
zipkin zombie zone zoom zurich`.split(/\s+/));

/** First names that are rarely anything else. Mark, Grace and Austin are not here. */
export const GIVEN_NAMES = new Set(`
bram daan sanne femke joost lotte maarten marijke sjoerd wouter ruben thijs jeroen gerrit arjan esra emre cem burak gökhan elif deniz murat selin
aino eero juha mika pekka timo sanna minna hanne ingeborg knut leif oddvar ragnhild sverre torbjørn torbjörn gunnar göran håkan åsa linnea ebba tuva
wanjiru njoroge wambui kiprono achieng otieno abimbola adeola ayodele babatunde chinwe chukwuemeka folake ngozi obinna olumide temitope yetunde zanele sipho nomvula lerato
arnav ananya aarav ishaan kavya nisha pallavi rohit sakshi shruti siddharth sneha swati tanvi vivek yash zubair faisal imrana nasreen rukhsana tahir waseem
minh thuy huong trang tuan hoang jiho minjun seojun jiwoo haruto sakura yuto kaito akihiro naoko shinji tomoko yoshiko
milagros marisela consuelo graciela hortensia joaquín jesús ángel andrés sofía lucía martín maría josé inés raúl héctor óscar víctor tomás nicolás beatriz
fionnuala aoife caoimhe eoin niall oisin padraig cormac roisin gráinne dermot fergus ewan iain hamish morag catriona
wendell reginald henrietta constance temperance imelda lucinda philomena leopold
aaliyah aaron abdul abdullah abigail abraham adaeze adam adele adrian adriana adrien agata agnes agnieszka ahmad ahmed aidan aiden aileen aisha akira
alan alana alastair albert alberto alejandra alejandro aleksander aleksandr aleksandra alena alessandra alessandro alessia alexander alexandra
alexandre alexei alexey alexis alfonso alfred alfredo alice alicia alina alison alistair allison alma alvaro alyssa amadou amanda amara amelia amelie
amina amir amira amit amy ana anastasia andre andrea andreas andrei andres andrew andrey andrzej angela angelica angelina angelo angus anika anil anita
anja anjali anke anna annabelle anne anneke annelise annette annie annika ansel anthony antje antoine anton antonia antonio anya arash arjun arlene
armando arnaud arnold artem arthur arturo arun aryan asha ashley ashok astrid aurelie aurelien ayesha aylin ayse barbara barry bartholomew bartosz
beata beatrice beatriz becky belinda benedict benedikt benedikta benjamin benoit bernadette bernard bernardo bernd bertrand bethany betty beverly
bianca bilal birgit bjorn björn blanca bogdan boris brandon branislav brenda brendan brett brian bridget brigitte britta bronwen bruce bruno bryan
caitlin callum camila camille carina carla carlo carlos carmen carol caroline carolyn caterina catherine cathy cecile cecilia cedric celeste
celia celine cesar chantal charlene charles charlie chiamaka chiara chidi chinedu chloe christa christelle christiane christina christine christoph
christophe christopher cindy claire clara clarence clarissa claude claudia claudio claus clemens clement clifford clothilde colette colin conchita
connor conor conrad constance constantin cordelia corinna corinne cornelia courtney cristian cristiano cristina curtis cynthia cyril dagmar daisuke
damian damien daniel daniela daniele danielle danny dante daria dariusz darren daryl dave david deborah debra declan deepak deepika deirdre delphine
denis denise dennis derek derrick desmond devon diana diane diarmuid diego dieter dietmar dietrich dimitra dimitri dimitrios dimitris dmitri dmitry
dolores dominic dominik dominique donald donna dora doreen doris dorota dorothea dorothy douglas duncan dustin dwayne dylan edgar edith eduard eduardo
edward edwin eileen ekaterina elaine eleanor elena eleni eleonora elias elif elijah elisa elisabeth elise eliza elizabeth ella ellen elodie elsa
elspeth elvira emanuele emeka emil emile emilia emilie emilio emily emma emmanuel emmanuelle enrico enrique eric erica erich erik erika erin ernest
ernesto erwin esmeralda esther etienne eugene eugenia eugenio eunice eva evan evelyn ewa ezekiel ezra fabian fabien fabio fabrice farah farhan farid
fatima fatimah fatou fatoumata federica federico felicia felicity felipe felix ferdinand fernanda fernando filip filippo fiona flavia flavio florian
folasade franca frances francesca francesco francine francisco franck francois francoise franz franziska françois françoise freda freddie frederic
frederick frederik freya friedrich frédéric fumiko gabriel gabriela gabriele gabriella gabrielle gareth garrett gary gavin gemma genevieve geneviève
geoffrey george georgina gerald geraldine gerard gerardo gerhard gertrude giacomo gianluca gideon gilbert gilles gina giorgio giovanna giovanni gisela
giulia giulio giuseppe gladys glenda glenn gloria godfrey gonzalo gordon graham graziella greg gregor gregory greta gretchen grigori grzegorz guadalupe
guido guillaume guillermo gunther gustav gustavo gwen gwendolyn habib hakan haley hamza hanna hannah hannelore hans harald harold harriet harry haruka
haruki harvey hassan hayley heather hector heidi heike heinrich heinz helen helena helene helga helmut hendrik henri henrietta henriette henrik
henrique henry herbert herman hermann hilary hilda hiroko hiroshi holger horatio howard hugh hugo humberto hussein hyacinth ibrahim ifeoma ignacio igor
ikram ilaria ilona ilse imogen imran ines inga ingeborg ingrid inès ioana irena irene irina iris irma isaac isabel isabella isabelle isaiah isla ismail
ivan ivana ivonne jacek jack jacob jacqueline jacques jade jaime jakob jakub jamal james jamie jan jana jane janet janice janina janine jared jarosław
jason javier jayden jean jeanette jeanne jeff jeffrey jelena jennifer jenny jens jeremiah jeremy jerome jerry jerzy jesse jessica jill jim jimmy
joachim joan joana joanna joanne joaquin joel joerg johan johann johanna johannes john johnny jonas jonathan jordi jorge josef josefina joseph
josephine joshua josé joyce juan juana judith judy juergen juho julian juliana julianna julie julien juliet juliette julio jun justin justyna jutta
jörg jürgen kamal kamala kamil karen karim karin karl karla karolina kasper katarina katarzyna kate katharina katherine kathleen kathryn kathy katie
katja katrin kavita kayla kazuki keiko keith kelly kelvin kenji kenneth kenta kerstin kevin khadija khaled khalid kieran kim kimberly kiran kirsten
klaus kofi konrad konstantin kristen kristian kristin kristina kristine krystyna krzysztof kunal kurt kwabena kwame kyle kyoko lachlan laila lakshmi
lara larissa larry lars latoya laura lauren laurence laurent lawrence layla lea leah leandro leila lena leon leona leonard leonardo leonid leonie
leonor leopold leroy leslie leticia lewis liam liana lidia liesl lila liliana lillian linda lindsay lindsey lionel lisa lise livia lloyd lola lorena
lorenzo loretta lori lorraine lothar lotte louis louise lourdes luca lucas lucia luciana luciano lucie lucien lucille lucinda lucy ludmila ludovic
ludwig luigi luis luisa lukas lukasz luke lydia lynn maciej maddison maeve magda magdalena magnus mahmoud maja makoto malcolm malgorzata malik mandy
manfred manuel manuela marcel marcela marcelo marcia marcin marco marcos marcus marek margaret margarita margaux margot marguerite maria mariam marian
mariana marianne marie mariella marilyn mario marion marisa marisol marius marjorie marko markus marlene marsha marta martha martin martina
marvin mary maryam masha massimo mateo mateusz matheus mathias mathieu mathilde matilda matteo matthew matthias matthieu maureen maurice mauricio
maurizio maxime maximilian maya małgorzata megan mehdi mehmet melanie melinda melissa mercedes meredith michael michaela michal michał michel michele
michelle miguel mihai mikael mike mikhail milan milena millicent milos mina ming miranda mireille miriam miroslav mitchell mohamed mohammad mohammed
mohan moira monica monika monique morgane moritz moses muhammad murat muriel mustafa myriam nabil nadia nadine nana nancy naomi natalia natalie natasha
nathalie nathan nathaniel naveen neha neil nelson nia niamh nicholas nick nicola nicolas nicole niels nigel nikhil nikita nikolai nikolaos nikolas nils
nina nino nkechi noah noel nora norbert noreen noriko nuno nur octavia odette okonkwo olaf oleg olga oliver olivia olivier oluwaseun omar oscar oskar
osman otto ottoline pablo pamela paolo pascal patrice patricia patricio patrick patrizia paul paula paulina pauline paulo pavel pawel paweł pedro peggy
penelope percival peregrine persephone petar pete peter petra petros philip philippa philippe phillip phoebe phyllis pierre pietro pilar piotr pooja
prakash pranav prasad preeti priscilla priya priyanka przemysław rachel radek rafael raffaele raghav rahul rainer raj rajesh rajiv ralf ralph ramesh
ramon ramona randall randy raphael raquel rashid raul ravi raymond rebecca regina reginald reiner reinhard renata renate renee rené rhiannon rhys
ricardo riccardo richard rickey rita robert roberta roberto robin rocio roderick rodney rodolfo rodrigo roger rohan roisin roland rolf romain roman
romeo ronald rosa rosalie rosalind rosanna rosario rosemary rosie roxanne ruairi rudolf rudolph rudy rupert russell ruth ryan róisín sabina sabine
sabrina saeed salma samantha samir samuel sandeep sandra sanjay saoirse sara sarah sascha satoshi sean sebastian sebastien selena selma serena sergei
sergey sergio seung seán shahid shannon sharon shaun shauna shawn sheila shelby sheryl shirley shreya sibylle sigrid silke silvia silvio simon simona
simone sinead siobhan siobhán sofia sofie solange soledad solveig sonia sonja sophia sophie soren stacey stanislav stanislaw stefan stefania stefanie
stefano stella stephan stephane stephanie stephen steve steven stuart stéphane sujata sunil sunita suresh susan susana susanna susanne suzanne sven
svenja svetlana sylvain sylvia sylvie sébastien søren tadeusz tadhg takashi takeshi tamara tammy tania tanja tanya tara tariq tatiana tatyana tendai
terence teresa terrance terry thabo thandiwe theodor theodora theodore theresa therese thiago thibault thierry thomas thorsten thérèse tiffany tim timo
timothy tina tobias todd tom tomas tomasz tommaso tommy toni tony torsten tracey tracy trevor tristan troy tyler tyrone ulrich ulrike umar ursula usha
uwe valentin valentina valeria valerie valérie vanessa vasily vera verena vernon veronica veronika vesna victor vijay vikram viktor viktoria vincent
vincenzo vinod viola violet violeta virginie vishal vittorio vivian vivienne vlad vladimir volker véronique walter wanda warren wayne wendy werner
wilfred wilhelm willem william winifred winston witold wojciech wolfgang xavier xiaoming ximena xiomara yan yann yannick yasmin yasmine yevgeny yolanda
yosef yousef youssef yuki yuri yusuf yvette yvonne zachary zahra zainab zara zeynep zoe zofia zoltan zoé zsofia zsófia zuzana`.split(/\s+/));

/** Ordinary words that are also last names, so they are allowed after a first name: Karen White */
const LAST_NAME_WORDS = new Set('baker banks bell berry best bird bishop black bond brooks brown bush butler carpenter carter case cash castle chance church cook crane cross day diamond drake field finch fisher flowers fox frost gardner gold gray green grey hall hawk hill hunter jewel king knight lane little long love march marsh martin mason may miller moody noble page park parker pope porter potter power price reed rich rivers rose savage sharp shepherd silver singer smith snow stone street strong summers swift taylor temple turner walker ward waters weaver white winter wolf wood woods wright young'.split(' '));

export const isGivenName = (word: string): boolean => GIVEN_NAMES.has(word.toLowerCase());
export const isLastNameWord = (word: string): boolean => LAST_NAME_WORDS.has(word.toLowerCase());

export function isCommonWord(word: string): boolean {
  if (/n['’]t$|^\p{L}{1,4}['’](?:re|ve|ll|d|m)$/iu.test(word)) return true;
  const w = word.toLowerCase().replace(/['’]s$/, '');
  if (COMMON_WORDS.has(w)) return true;
  if (GIVEN_NAMES.has(w)) return false;
  if (w.includes('-')) return w.split('-').every((part) => part.length < 2 || isCommonWord(part));
  for (const ending of ['s', 'es', 'ed', 'd', 'ing', 'ly', 'er']) {
    if (!w.endsWith(ending) || w.length - ending.length < 4) continue;
    const base = w.slice(0, -ending.length);
    if (COMMON_WORDS.has(base) || ((ending === 'ing' || ending === 'er') && COMMON_WORDS.has(base + 'e'))) return true;
  }
  return false;
}
