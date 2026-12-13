package catalog

import (
	"net/url"
	"regexp"
	"sort"
	"strings"
)

// Detect a subject, not AI-generated advice or an AI support feature. Summaries
// often mention ML as a future application of basic Python, so they are excluded.
var aiSubject = regexp.MustCompile(`(?i)(нейросет|нейронн\p{L}*\s+сет|искусственн\p{L}*\s+интеллект|машинн\p{L}*\s+обучен|глубок\p{L}*\s+обучен|компьютерн\p{L}*\s+зрени|machine\s+learning|deep\s+learning|computer\s+vision|chatgpt|deepseek|claude|langchain|langgraph|tensorflow|pytorch|scikit[ -]?learn|stable\s+diffusion|midjourney|(^|[^\p{L}\p{N}])(ai|ии|ml|llm|nlp|gpt|rag)([^\p{L}\p{N}]|$))`)
var withoutAI = regexp.MustCompile(`(?i)(^|[^\p{L}\p{N}])без\s+(ии|ai|нейросет|нейронн|chatgpt|gpt|claude|deepseek)([^\p{L}\p{N}]|\p{L}*($|[^\p{L}\p{N}]))`)

var vibeSubject = regexp.MustCompile(`(?i)(^|[^\p{L}\p{N}])(вайб[ -]?кодинг\p{L}*|vibe[ -]?coding)([^\p{L}\p{N}]|$)`)
var devOpsSubject = regexp.MustCompile(`(?i)(^|[^\p{L}\p{N}])(dev[ -]?ops|девопс|docker|kubernetes|k8s|terraform|ansible|helm|gitops|mlops|ci[ /-]?cd|jenkins|sre|инфраструктура как код|контейнеризаци\p{L}*)([^\p{L}\p{N}]|$)`)

func IsDevOpsCourse(c Course) bool {
	if devOpsSubject.MatchString(c.Title) {
		return true
	}
	for _, topic := range c.Topics {
		if devOpsSubject.MatchString(topic) {
			return true
		}
	}
	return false
}

func matchesTrack(c Course, track string) bool {
	switch track {
	case "":
		return true
	case "ai":
		return IsAICourse(c)
	case "devops":
		return IsDevOpsCourse(c)
	case "vibe-coding":
		if !IsAICourse(c) {
			return false
		}
		if vibeSubject.MatchString(c.Title) {
			return true
		}
		for _, topic := range c.Topics {
			if !withoutAI.MatchString(topic) && vibeSubject.MatchString(topic) {
				return true
			}
		}
	}
	return false
}

func IsAICourse(c Course) bool {
	if withoutAI.MatchString(c.Title) {
		return false
	}
	if aiSubject.MatchString(c.Title) || vibeSubject.MatchString(c.Title) {
		return true
	}
	for _, topic := range c.Topics {
		if !withoutAI.MatchString(topic) && (aiSubject.MatchString(topic) || vibeSubject.MatchString(topic)) {
			return true
		}
	}
	return false
}

var discoverySchools = []string{"practicum", "otus", "hexlet", "stepik", "skillbox", "netology", "skillfactory", "skypro", "htmlacademy", "purpleschool", "codebasics", "javarush", "javascript"}

func schoolKey(c Course) string {
	u, _ := url.Parse(c.Source)
	host := ""
	if u != nil {
		host = strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	}
	for _, v := range [][2]string{{"practicum.yandex.ru", "practicum"}, {"practicum.yandex.com", "practicum"}, {"otus.ru", "otus"}, {"hexlet.io", "hexlet"}, {"stepik.org", "stepik"}, {"skillbox.ru", "skillbox"}, {"netology.ru", "netology"}, {"skillfactory.ru", "skillfactory"}, {"sky.pro", "skypro"}, {"skypro.ru", "skypro"}, {"htmlacademy.ru", "htmlacademy"}, {"purpleschool.ru", "purpleschool"}, {"code-basics.com", "codebasics"}, {"javarush.com", "javarush"}, {"javarush.ru", "javarush"}, {"javascript.ru", "javascript"}} {
		if host == v[0] || strings.HasSuffix(host, "."+v[0]) {
			return v[1]
		}
	}
	name := strings.Join(strings.Fields(strings.ToLower(c.Provider)), " ")
	for _, v := range [][2]string{{"яндекс практикум", "practicum"}, {"практикум", "practicum"}, {"хекслет", "hexlet"}, {"code basics (хекслет)", "codebasics"}, {"code basics", "codebasics"}, {"html academy", "htmlacademy"}, {"javascript.ru", "javascript"}} {
		if name == v[0] {
			return v[1]
		}
	}
	return name
}

func schoolPriority(key string) int {
	for i, name := range discoverySchools {
		if name == key {
			return i
		}
	}
	return len(discoverySchools)
}

type discoverySchool struct {
	key   string
	items [2][]Result // Ordinary courses and explicitly AI-related subjects.
	next  [2]int
	shown int
}

// The website's canonical page size is also the scheduling window. Keep this
// independent of the requested page size so changing pagination never reranks.
const discoveryWindow = 18

type discoveryBudget struct {
	window, ai, other, usedAI, usedOther int
}

// Apply once to the complete matching set, before HTTP pagination. No course is
// added, removed or duplicated, and a later page is a continuation of this order.
// Confirmation groups remain strict boundaries; an AI-content quota never
// promotes an unverified match ahead of a confirmed result.
func discoveryOrder(in []Result) []Result {
	out := make([]Result, 0, len(in))
	shown := map[string]int{}
	for start := 0; start < len(in); {
		end := start + 1
		for end < len(in) && in[end].ProfileMatch == in[start].ProfileMatch {
			end++
		}
		bySchool := map[string]*discoverySchool{}
		for _, item := range in[start:end] {
			key := schoolKey(item.Course)
			if bySchool[key] == nil {
				bySchool[key] = &discoverySchool{key: key, shown: shown[key]}
			}
			lane := 0
			if item.AICourse {
				lane = 1
			}
			p := bySchool[key]
			p.items[lane] = append(p.items[lane], item)
		}
		pools := make([]*discoverySchool, 0, len(bySchool))
		for _, pool := range bySchool {
			pools = append(pools, pool)
		}
		sort.Slice(pools, func(i, j int) bool {
			a, b := pools[i].key, pools[j].key
			if schoolPriority(a) != schoolPriority(b) {
				return schoolPriority(a) < schoolPriority(b)
			}
			return a < b
		})
		var dominant *discoverySchool
		remainingAI := 0
		for _, pool := range pools {
			remainingAI += len(pool.items[1])
			if dominant == nil || len(pool.items[0])+len(pool.items[1]) > len(dominant.items[0])+len(dominant.items[1]) {
				dominant = pool
			}
		}
		remainingOther := end - start - len(dominant.items[0]) - len(dominant.items[1])
		budget := discoveryBudget{window: -1}
		spreadStart, spreadAI, spreadOther := -1, 0, 0
		for len(out) < end {
			window := len(out) / discoveryWindow
			if budget.window != window {
				windowsLeft := (end-1)/discoveryWindow - window + 1
				budget = discoveryBudget{window: window}
				if window == 0 {
					// Keep the initial overview broad; spread the remaining stock over
					// later pages instead of consuming smaller schools at the front.
					budget.ai = min(discoveryWindow, max((remainingAI+windowsLeft-1)/windowsLeft, remainingAI-windowsLeft+1))
					budget.other = min(discoveryWindow, max(len(pools)-1, remainingOther-windowsLeft+1))
				} else {
					if spreadStart == -1 {
						spreadStart, spreadAI, spreadOther = len(out), remainingAI, remainingOther
					}
					through := min(end, (window+1)*discoveryWindow) - spreadStart
					capacity := end - spreadStart
					// Weight cumulative shares by actual card capacity: a two-card
					// final page must not reserve as much inventory as a full page.
					// Unspent shares carry forward, including sparse stock in the tail.
					budget.ai = max(0, spreadAI*through/capacity-(spreadAI-remainingAI))
					budget.other = max(0, spreadOther*through/capacity-(spreadOther-remainingOther))
				}
			}
			lane := 0
			if (len(out)+1)%3 == 0 && budget.usedAI < budget.ai {
				lane = 1
			}
			var best *discoverySchool
			preferred := lane
			for relaxation := 0; relaxation < 3 && best == nil; relaxation++ {
				for attempt := 0; attempt < 2 && best == nil; attempt++ {
					lane = (preferred + attempt) % 2
					for _, pool := range pools {
						if pool.next[lane] == len(pool.items[lane]) {
							continue
						}
						if relaxation < 2 {
							// If only AI subjects remain, exceed their allowance before
							// spending the smaller schools' supply for future pages.
							if (relaxation == 0 && lane == 1 && budget.usedAI >= budget.ai) || (pool != dominant && budget.usedOther >= budget.other) {
								continue
							}
							// When only smaller schools have AI courses, retain one
							// minority slot for that subject rather than spending it on
							// an ordinary course before the first AI position.
							if lane == 0 && pool != dominant && remainingAI > 0 && budget.ai > 0 && budget.usedAI == 0 && dominant.next[1] == len(dominant.items[1]) && budget.other-budget.usedOther <= 1 {
								continue
							}
						}
						if best == nil || pool.shown < best.shown {
							best = pool
						}
					}
				}
			}
			out = append(out, best.items[lane][best.next[lane]])
			if lane == 1 {
				budget.usedAI++
				remainingAI--
			}
			if best != dominant {
				budget.usedOther++
				remainingOther--
			}
			best.next[lane]++
			best.shown++
			shown[best.key] = best.shown
		}
		start = end
	}
	return out
}
