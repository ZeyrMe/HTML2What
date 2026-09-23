```json
{
  "title": "Framework Performance Benchmarks",
  "author": "Jordan Lee",
  "site": "Jordan Lee",
  "published": ""
}
```

We measured the response latency of several popular frameworks under realistic workloads. Here are the results:

<table>
  <thead>
    <tr>
      <th>Framework</th>
      <th>Latency (ms)</th>
      <th>Year</th>
      <th>Runtime</th>
      <th>Notes</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Alpha</td>
      <td>12</td>
      <td>2019</td>
      <td>Native</td>
      <td>Fastest overall</td>
    </tr>
    <tr>
      <td>Bravo</td>
      <td>25</td>
      <td>2020</td>
      <td>JIT</td>
      <td>Uses aggressive caching</td>
    </tr>
    <tr>
      <td>Charlie 2.0</td>
      <td>40</td>
      <td>2018</td>
      <td>Interpreted</td>
      <td>Legacy support only</td>
    </tr>
    <tr>
      <td>Delta optimized</td>
      <td>55</td>
      <td>2021</td>
      <td>Native</td>
      <td>Requires custom config</td>
    </tr>
    <tr>
      <td>Echo</td>
      <td>90</td>
      <td>2017</td>
      <td>VM</td>
      <td>Most popular in surveys</td>
    </tr>
    <tr>
      <td>Foxtrot</td>
      <td>150</td>
      <td>2022</td>
      <td>Interpreted</td>
      <td>Still in beta</td>
    </tr>
  </tbody>
</table>

The fastest frameworks tend to use native compilation, while interpreted runtimes show higher latency across the board.

## Memory Usage

<table>
  <thead>
    <tr>
      <th>Framework</th>
      <th>Peak Memory (MB)</th>
      <th>Idle Memory (MB)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>Alpha</td>
      <td>45</td>
      <td>12</td>
    </tr>
    <tr>
      <td>Bravo</td>
      <td>120</td>
      <td>38</td>
    </tr>
    <tr>
      <td>Charlie 2.0</td>
      <td>200</td>
      <td>95</td>
    </tr>
    <tr>
      <td>Echo</td>
      <td>310</td>
      <td>150</td>
    </tr>
  </tbody>
</table>

Memory consumption varies widely and does not always correlate with latency performance.