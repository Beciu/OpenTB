{{/* The .env file as a dict: KEY=value lines, comments and blank lines skipped,
     quotes and ` # comments` after unquoted values dropped. */}}
{{- define "opentb.env" -}}
{{- $env := dict -}}
{{- range splitList "\n" (required "pass your settings: --set-file envFile=.env" .Values.envFile) -}}
{{- $l := trim . -}}
{{- if and $l (not (hasPrefix "#" $l)) (contains "=" $l) -}}
{{- $kv := regexSplit "=" $l 2 -}}
{{- $k := trim (index $kv 0) | trimPrefix "export " | trim -}}
{{- $v := trim (index $kv 1) -}}
{{- if or (hasPrefix "\"" $v) (hasPrefix "'" $v) -}}
{{- $v = trimAll "\"'" $v -}}
{{- else -}}
{{- $v = regexReplaceAll "\\s+#.*$" $v "" -}}
{{- end -}}
{{- $_ := set $env $k $v -}}
{{- end -}}
{{- end -}}
{{- toJson $env -}}
{{- end -}}

{{/* A port: the value set for the chart, else the .env variable (an
     "127.0.0.1:1112" form keeps only 1112), else the default. */}}
{{- define "opentb.port" -}}
{{- $env := include "opentb.env" .root | fromJson -}}
{{- $p := regexReplaceAll ".*:" (toString (coalesce .value (get $env .var) .default)) "" -}}
{{- if not (regexMatch "^[0-9]+$" $p) -}}{{- fail (printf "%s is not a port: %s" .var $p) -}}{{- end -}}
{{- $p -}}
{{- end -}}

{{- define "opentb.dbEnv" -}}
{{- $env := include "opentb.env" . | fromJson -}}
- { name: POSTGRES_USER, value: {{ get $env "POSTGRES_USER" | default "opentb" | quote }} }
- { name: POSTGRES_PASSWORD, valueFrom: { secretKeyRef: { name: opentb-env, key: POSTGRES_PASSWORD } } }
- { name: POSTGRES_DB, value: {{ get $env "POSTGRES_DB" | default "opentb" | quote }} }
- { name: TZ, value: {{ get $env "TZ" | default "Europe/Bucharest" | quote }} }
{{- end -}}
