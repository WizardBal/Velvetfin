// SPDX-License-Identifier: GPL-3.0-only

using System.Collections.Generic;

namespace Jellyfin.Plugin.Velvetfin.Api;

/// <summary>A permitted Home operation and its native query parameters.</summary>
/// <param name="Operation">An exact registered Home read.</param>
/// <param name="Parameters">The arguments to the native GET action.</param>
public sealed record HomeReadQuery(string Operation, Dictionary<string, string> Parameters);
