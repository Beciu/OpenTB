{{/* The .env text (values.env) as a map, then extraEnv on top. Comment and
     blank lines are skipped; surrounding quotes are dropped. */}}
{{- define "opentb.env" -}}
{{- $out := dict -}}
{{- range $line := regexSplit "\r?\n" (default "" .Values.env) -1 -}}
{{- $l := trim $line -}}
{{- if and $l (not (hasPrefix "#" $l)) (contains "=" $l) -}}
{{- $kv := splitn "=" 2 $l -}}
{{- $k := trim (trimPrefix "export " $kv._0) -}}
{{- $v := trim $kv._1 -}}
{{- if and (ge (len $v) 2) (or (and (hasPrefix "\"" $v) (hasSuffix "\"" $v)) (and (hasPrefix "'" $v) (hasSuffix "'" $v))) -}}
{{- $v = substr 1 (int (sub (len $v) 1)) $v -}}
{{- end -}}
{{- $_ := set $out $k $v -}}
{{- end -}}
{{- end -}}
{{- range $k, $v := .Values.extraEnv -}}
{{- $_ := set $out $k (toString $v) -}}
{{- end -}}
{{- toYaml $out -}}
{{- end -}}

{{/* A port from .env when it is a plain number, else the chart's value. */}}
{{- define "opentb.port" -}}
{{- $v := index .env .key | default "" | toString -}}
{{- if regexMatch "^[0-9]+$" $v }}{{ $v }}{{ else }}{{ .fallback }}{{ end -}}
{{- end -}}

{{- define "opentb.labels" -}}
app.kubernetes.io/part-of: opentb
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}
