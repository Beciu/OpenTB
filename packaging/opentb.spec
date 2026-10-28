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

# The images are Docker image layers, not ELF files to strip or scan
%global __os_install_post %{nil}
%global debug_package %{nil}

%description
OpenTB serves live arrivals, vehicles and routes for Bucharest's buses,
trams, trolleybuses and metro, from info.stb and mo-bi, as a web app.
It runs as Docker containers (database, backend, frontend) started by
the opentb systemd service. The backend and frontend images come with
the package; settings are in /etc/opentb/opentb.env.

%prep
cp %{SOURCE7} .

%build

%install
install -D -m 0644 %{SOURCE0} %{buildroot}%{_datadir}/opentb/docker-compose.yml
install -D -m 0644 %{SOURCE3} %{buildroot}%{_datadir}/opentb/images.tar
install -D -m 0644 %{SOURCE1} %{buildroot}%{_unitdir}/opentb.service
install -D -m 0600 %{SOURCE2} %{buildroot}%{_sysconfdir}/opentb/opentb.env
install -D -m 0755 %{SOURCE4} %{buildroot}%{_libexecdir}/opentb/wait-dns
install -D -m 0755 %{SOURCE5} %{buildroot}%{_libexecdir}/opentb/load-images
install -D -m 0755 %{SOURCE6} %{buildroot}%{_libexecdir}/opentb/check-dns
install -d -m 0755 %{buildroot}%{_sharedstatedir}/opentb/local-data

%post
if [ "$1" -eq 1 ]; then
  # New install: the backend container runs as uid 1000 (node) and writes
  # the owner files here
  chown 1000:1000 %{_sharedstatedir}/opentb/local-data
  # and gets its own database password instead of the example one
  if grep -q '^POSTGRES_PASSWORD=change-me$' %{_sysconfdir}/opentb/opentb.env; then
    pw=$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
    sed -i "s/^POSTGRES_PASSWORD=change-me$/POSTGRES_PASSWORD=$pw/" %{_sysconfdir}/opentb/opentb.env
  fi
fi
%systemd_post opentb.service

%preun
%systemd_preun opentb.service

%postun
%systemd_postun_with_restart opentb.service

%files
%license LICENSE
%dir %{_sysconfdir}/opentb
%config(noreplace) %attr(0600,root,root) %{_sysconfdir}/opentb/opentb.env
%{_unitdir}/opentb.service
%{_datadir}/opentb
%{_libexecdir}/opentb
%dir %{_sharedstatedir}/opentb
# owned by the backend's uid 1000 after install (see %post)
%dir %verify(not user group) %{_sharedstatedir}/opentb/local-data

%changelog
* Wed Oct 28 2026 OpenTB <opentb@users.noreply.github.com> - 0.4.0-1
- First package: the opentb service waits for DNS at boot and restarts
  OpenTB when the backend can't look up names.
