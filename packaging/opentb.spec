# OpenTB RPM (Rocky Linux / RHEL 9). Built by packaging/build-rpm.sh,
# which passes the version and puts the sources in place.

Name:           opentb
Version:        %{opentb_version}
Release:        %{opentb_release}%{?dist}
Summary:        Live Bucharest public transport: arrivals, map and AC reports
License:        AGPL-3.0-or-later
URL:            https://github.com/Beciu/OpenTB
Source0:        docker-compose.yml
Source1:        opentb.service
Source2:        opentb.env
Source3:        images.tar
Source4:        wait-dns
Source5:        load-images
Source6:        check-dns
Source7:        LICENSE
ExclusiveArch:  x86_64
BuildRequires:  systemd-rpm-macros
Requires:       docker-compose-plugin
Requires:       /usr/bin/docker
%{?systemd_requires}

# Everything but the systemd unit lives here, like the server's other services
%global home /srv/opentb

# The images are Docker image layers, not ELF files to strip or scan
%global __os_install_post %{nil}
%global debug_package %{nil}

%description
OpenTB serves live arrivals, vehicles and routes for Bucharest's buses,
trams, trolleybuses and metro, from info.stb and mo-bi, as a web app.
It runs as Docker containers (database, backend, frontend) started by
the opentb systemd service. The backend and frontend images come with
the package. Everything lives in /srv/opentb: settings in opentb.env,
owner files in local-data.

%prep
cp %{SOURCE7} .

%build

%install
install -D -m 0644 %{SOURCE0} %{buildroot}%{home}/docker-compose.yml
install -D -m 0644 %{SOURCE3} %{buildroot}%{home}/images.tar
install -D -m 0600 %{SOURCE2} %{buildroot}%{home}/opentb.env
install -D -m 0755 %{SOURCE4} %{buildroot}%{home}/scripts/wait-dns
install -D -m 0755 %{SOURCE5} %{buildroot}%{home}/scripts/load-images
install -D -m 0755 %{SOURCE6} %{buildroot}%{home}/scripts/check-dns
install -d -m 0755 %{buildroot}%{home}/local-data
install -D -m 0644 %{SOURCE1} %{buildroot}%{_unitdir}/opentb.service

%post
# The backend container runs as uid 1000 (node) and writes the owner files
chown 1000:1000 %{home}/local-data
# A new install gets its own database password instead of the example one
if [ "$1" -eq 1 ] && grep -q '^POSTGRES_PASSWORD=change-me$' %{home}/opentb.env; then
  pw=$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
  sed -i "s/^POSTGRES_PASSWORD=change-me$/POSTGRES_PASSWORD=$pw/" %{home}/opentb.env
fi
%systemd_post opentb.service

%preun
%systemd_preun opentb.service

%postun
%systemd_postun_with_restart opentb.service

%files
%license LICENSE
%dir %{home}
%config(noreplace) %attr(0600,root,root) %{home}/opentb.env
%{home}/docker-compose.yml
%{home}/images.tar
%{home}/scripts
# owned by the backend's uid 1000 (see %post)
%dir %verify(not user group) %{home}/local-data
%{_unitdir}/opentb.service

%changelog
* Wed Oct 28 2026 OpenTB <opentb@users.noreply.github.com> - 0.4.0-2
- Everything lives in /srv/opentb (settings, owner files, Compose file,
  images, scripts).

* Wed Oct 28 2026 OpenTB <opentb@users.noreply.github.com> - 0.4.0-1
- First package: the opentb service waits for DNS at boot and restarts
  OpenTB when the backend can't look up names.
